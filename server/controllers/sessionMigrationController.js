import prisma from "../lib/prisma.js";

export const migrateAcademicSession = async (req, res) => {
  try {
    const fromSessionId = Number(req.body.fromSessionId);

    if (!Number.isInteger(fromSessionId) || fromSessionId < 1) {
      return res.status(400).json({
        message: "A valid source academic session ID is required",
      });
    }

    const result = await prisma.$transaction(async (tx) => {
      const fromSession = await tx.academicSession.findUnique({
        where: {
          id: fromSessionId,
        },
        include: {
          terms: true,
        },
      });

      if (!fromSession) {
        throw new Error("SOURCE_SESSION_NOT_FOUND");
      }

      if (fromSession.status !== "ACTIVE") {
        throw new Error("SOURCE_SESSION_NOT_ACTIVE");
      }

      const existingMigration = await tx.sessionMigration.findUnique({
        where: {
          fromSessionId,
        },
      });

      if (existingMigration) {
        throw new Error("SESSION_ALREADY_MIGRATED");
      }

      const activeSessionCount = await tx.academicSession.count({
        where: {
          status: "ACTIVE",
          id: {
            not: fromSessionId,
          },
        },
      });

      if (activeSessionCount > 0) {
        throw new Error("ANOTHER_ACTIVE_SESSION_EXISTS");
      }

      const firstTerm = fromSession.terms.find(
        (term) => term.name === "First Term",
      );

      const thirdTerm = fromSession.terms.find(
        (term) => term.name === "Third Term",
      );

      if (!firstTerm || !thirdTerm) {
        throw new Error("REQUIRED_TERMS_NOT_FOUND");
      }

      if (thirdTerm.status !== "ACTIVE") {
        throw new Error("THIRD_TERM_NOT_ACTIVE");
      }

      const sessionNameMatch = fromSession.name.match(/^(\d{4})\/(\d{4})$/);

      if (!sessionNameMatch) {
        throw new Error("INVALID_SESSION_NAME");
      }

      const nextSessionName = `${Number(sessionNameMatch[1]) + 1}/${Number(sessionNameMatch[2]) + 1}`;

      const nextSessionSequence = fromSession.sequence + 1;

      const existingNextSession = await tx.academicSession.findFirst({
        where: {
          OR: [{ name: nextSessionName }, { sequence: nextSessionSequence }],
        },
      });

      if (existingNextSession) {
        throw new Error("NEXT_SESSION_ALREADY_EXISTS");
      }

      // Get the historical student placements for this session.
      const placements = await tx.studentClassPlacement.findMany({
        where: {
          academicSessionId: fromSessionId,
        },
        include: {
          student: true,
          class: true,
        },
        orderBy: {
          studentId: "asc",
        },
      });

      if (placements.length === 0) {
        throw new Error("NO_STUDENT_PLACEMENTS");
      }

      // Group students by their historical class.
      const classGroups = new Map();

      for (const placement of placements) {
        if (!classGroups.has(placement.classId)) {
          classGroups.set(placement.classId, []);
        }

        classGroups.get(placement.classId).push(placement);
      }

      const promotionRecords = [];

      // Validate every class before applying any decisions.
      for (const [classId, classPlacements] of classGroups) {
        const className = classPlacements[0].class.name;

        const classResultSheet = await tx.classResultSheet.findUnique({
          where: {
            classId_academicSessionId_termId: {
              classId,
              academicSessionId: fromSessionId,
              termId: thirdTerm.id,
            },
          },
        });

        if (!classResultSheet || classResultSheet.status !== "APPROVED") {
          throw new Error(`THIRD_TERM_SHEET_NOT_APPROVED:${className}`);
        }

        const publication = await tx.resultPublication.findUnique({
          where: {
            classId_academicSessionId_termId: {
              classId,
              academicSessionId: fromSessionId,
              termId: thirdTerm.id,
            },
          },
        });

        if (!publication?.publishedAt) {
          throw new Error(`THIRD_TERM_NOT_PUBLISHED:${className}`);
        }

        const promotion = await tx.promotion.findUnique({
          where: {
            fromClassId_fromSessionId: {
              fromClassId: classId,
              fromSessionId,
            },
          },
          include: {
            fromClass: true,
            toClass: true,
            decisions: true,
          },
        });

        if (!promotion || !promotion.finalizedAt || promotion.appliedAt) {
          throw new Error(`PROMOTION_NOT_FINALIZED:${className}`);
        }

        const placementStudentIds = new Set(
          classPlacements.map((placement) => placement.studentId),
        );

        const decisionStudentIds = new Set(
          promotion.decisions.map((decision) => decision.studentId),
        );

        const hasMissingDecision = [...placementStudentIds].some(
          (studentId) => !decisionStudentIds.has(studentId),
        );

        const hasUnexpectedDecision = [...decisionStudentIds].some(
          (studentId) => !placementStudentIds.has(studentId),
        );

        if (
          hasMissingDecision ||
          hasUnexpectedDecision ||
          placementStudentIds.size !== decisionStudentIds.size
        ) {
          throw new Error(`PROMOTION_ROSTER_MISMATCH:${className}`);
        }

        const classNamePattern = /^(JSS[1-3]|SS[1-3])([A-Z])$/;
        const fromMatch = className.match(classNamePattern);

        if (!fromMatch) {
          throw new Error(`INVALID_SOURCE_CLASS_NAME:${className}`);
        }

        const nextClassMap = {
          JSS1: "JSS2",
          JSS2: "JSS3",
          JSS3: "SS1",
          SS1: "SS2",
          SS2: "SS3",
        };

        const isSS3 = fromMatch[1] === "SS3";

        if (isSS3) {
          if (promotion.toClassId !== null) {
            throw new Error(`SS3_HAS_TARGET_CLASS:${className}`);
          }

          if (
            promotion.decisions.some(
              (decision) => decision.decision !== "GRADUATE",
            )
          ) {
            throw new Error(`INVALID_SS3_DECISIONS:${className}`);
          }
        } else {
          if (!promotion.toClass) {
            throw new Error(`PROMOTION_TARGET_MISSING:${className}`);
          }

          const expectedLevel = nextClassMap[fromMatch[1]];
          const targetMatch = promotion.toClass.name.match(classNamePattern);

          if (
            !targetMatch ||
            targetMatch[1] !== expectedLevel ||
            targetMatch[2] !== fromMatch[2]
          ) {
            throw new Error(`INVALID_PROMOTION_TARGET:${className}`);
          }

          if (
            promotion.decisions.some(
              (decision) => !["PROMOTE", "REPEAT"].includes(decision.decision),
            )
          ) {
            throw new Error(`INVALID_PROMOTION_DECISIONS:${className}`);
          }
        }

        promotionRecords.push({
          promotion,
          classPlacements,
        });
      }

      // Create the new academic session.
      const toSession = await tx.academicSession.create({
        data: {
          name: nextSessionName,
          sequence: nextSessionSequence,
          status: "ACTIVE",
        },
      });

      // Create the new session's terms.
      await tx.term.createMany({
        data: [
          {
            name: "First Term",
            academicSessionId: toSession.id,
            status: "ACTIVE",
          },
          {
            name: "Second Term",
            academicSessionId: toSession.id,
            status: "UPCOMING",
          },
          {
            name: "Third Term",
            academicSessionId: toSession.id,
            status: "UPCOMING",
          },
        ],
      });

      const newFirstTerm = await tx.term.findUnique({
        where: {
          academicSessionId_name: {
            academicSessionId: toSession.id,
            name: "First Term",
          },
        },
      });

      // Create a graduation cohort if SS3 students are graduating.
      const hasGraduates = promotionRecords.some(({ promotion }) =>
        promotion.decisions.some(
          (decision) => decision.decision === "GRADUATE",
        ),
      );

      let graduateClass = null;

      if (hasGraduates) {
        graduateClass = await tx.graduateClass.create({
          data: {
            name: `Graduate Class of ${fromSession.name}`,
            graduationSessionId: fromSessionId,
          },
        });
      }

      let promotedCount = 0;
      let repeatedCount = 0;
      let graduatedCount = 0;

      // Apply decisions and create historical placements.
      for (const { promotion, classPlacements } of promotionRecords) {
        const placementByStudentId = new Map(
          classPlacements.map((placement) => [placement.studentId, placement]),
        );

        for (const decision of promotion.decisions) {
          const placement = placementByStudentId.get(decision.studentId);

          if (!placement) {
            throw new Error("PROMOTION_STUDENT_PLACEMENT_NOT_FOUND");
          }

          if (decision.decision === "GRADUATE") {
            const existingGraduation = await tx.graduation.findUnique({
              where: {
                studentId: decision.studentId,
              },
            });

            if (existingGraduation) {
              throw new Error("STUDENT_ALREADY_HAS_GRADUATION_RECORD");
            }

            await tx.graduation.create({
              data: {
                studentId: decision.studentId,
                graduateClassId: graduateClass.id,
                fromClassId: promotion.fromClassId,
                promotionDecisionId: decision.id,
              },
            });

            graduatedCount++;
            continue;
          }

          const nextClassId =
            decision.decision === "PROMOTE"
              ? promotion.toClassId
              : placement.classId;

          if (decision.decision === "PROMOTE") {
            await tx.student.update({
              where: {
                id: decision.studentId,
              },
              data: {
                classId: nextClassId,
              },
            });

            promotedCount++;
          } else {
            repeatedCount++;
          }

          await tx.studentClassPlacement.create({
            data: {
              studentId: decision.studentId,
              classId: nextClassId,
              academicSessionId: toSession.id,
              startingTermId: newFirstTerm.id,
            },
          });
        }

        await tx.promotion.update({
          where: {
            id: promotion.id,
          },
          data: {
            appliedAt: new Date(),
          },
        });
      }

      // Complete the old session.
      await tx.academicSession.update({
        where: {
          id: fromSessionId,
        },
        data: {
          status: "COMPLETED",
        },
      });

      // Record the migration for audit purposes.
      const migration = await tx.sessionMigration.create({
        data: {
          fromSessionId,
          toSessionId: toSession.id,
          performedById: req.user.userId,
        },
      });

      return {
        migration,
        fromSession: fromSession.name,
        toSession: toSession.name,
        promotedCount,
        repeatedCount,
        graduatedCount,
      };
    });

    return res.status(200).json({
      message: "Academic session migrated successfully",
      ...result,
    });
  } catch (error) {
    console.error("Error migrating academic session:", error);

    const errors = {
      SOURCE_SESSION_NOT_FOUND: [404, "Source academic session not found"],
      SOURCE_SESSION_NOT_ACTIVE: [
        409,
        "Only the active academic session can be migrated",
      ],
      SESSION_ALREADY_MIGRATED: [
        409,
        "This academic session has already been migrated",
      ],
      ANOTHER_ACTIVE_SESSION_EXISTS: [
        409,
        "Another academic session is already active",
      ],
      REQUIRED_TERMS_NOT_FOUND: [409, "First Term or Third Term was not found"],
      THIRD_TERM_NOT_ACTIVE: [
        409,
        "Third Term must be active before migration",
      ],
      INVALID_SESSION_NAME: [
        400,
        "Academic session name must use the YYYY/YYYY format",
      ],
      NEXT_SESSION_ALREADY_EXISTS: [
        409,
        "The next academic session already exists",
      ],
      NO_STUDENT_PLACEMENTS: [
        409,
        "No student placements were found for this session",
      ],
      STUDENT_ALREADY_HAS_GRADUATION_RECORD: [
        409,
        "A student already has a graduation record",
      ],
      PROMOTION_STUDENT_PLACEMENT_NOT_FOUND: [
        409,
        "A promotion decision has no matching historical placement",
      ],
    };

    if (errors[error.message]) {
      const [status, message] = errors[error.message];

      return res.status(status).json({ message });
    }

    const prefixes = [
      [
        "THIRD_TERM_SHEET_NOT_APPROVED:",
        "Third Term result sheet is not approved for ",
      ],
      [
        "THIRD_TERM_NOT_PUBLISHED:",
        "Third Term results have not been published for ",
      ],
      [
        "PROMOTION_NOT_FINALIZED:",
        "Promotion decisions have not been finalized for ",
      ],
      [
        "PROMOTION_ROSTER_MISMATCH:",
        "Promotion decisions do not match the historical roster for ",
      ],
      ["INVALID_SOURCE_CLASS_NAME:", "Invalid source class name: "],
      ["SS3_HAS_TARGET_CLASS:", "SS3 must not have a target class: "],
      [
        "INVALID_SS3_DECISIONS:",
        "All SS3 students must have GRADUATE decisions: ",
      ],
      ["PROMOTION_TARGET_MISSING:", "Promotion target is missing for "],
      ["INVALID_PROMOTION_TARGET:", "Invalid promotion target for "],
      [
        "INVALID_PROMOTION_DECISIONS:",
        "Only PROMOTE and REPEAT decisions are allowed for ",
      ],
    ];

    const matchingPrefix = prefixes.find(([prefix]) =>
      error.message.startsWith(prefix),
    );

    if (matchingPrefix) {
      const [prefix, message] = matchingPrefix;

      return res.status(409).json({
        message: `${message}${error.message.slice(prefix.length)}`,
      });
    }

    return res.status(500).json({
      message: "Failed to migrate academic session",
    });
  }
};
