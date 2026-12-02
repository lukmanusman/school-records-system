import prisma from "../lib/prisma.js";

export const preparePromotion = async (req, res) => {
  try {
    const { fromClassId, toClassId, fromSessionId } = req.body;
    const fromClassIdNumber = Number(fromClassId);
    const toClassIdNumber =
      toClassId === undefined || toClassId === null || toClassId === ""
        ? null
        : Number(toClassId);
    const fromSessionIdNumber = Number(fromSessionId);

    if (
      !Number.isInteger(fromClassIdNumber) ||
      fromClassIdNumber < 1 ||
      !Number.isInteger(fromSessionIdNumber) ||
      fromSessionIdNumber < 1 ||
      (toClassIdNumber !== null &&
        (!Number.isInteger(toClassIdNumber) || toClassIdNumber < 1))
    ) {
      return res.status(400).json({
        message: "Invalid source class, target class, or academic session ID",
      });
    }

    if (fromClassIdNumber === toClassIdNumber) {
      return res.status(400).json({
        message: "Source and target classes must be different",
      });
    }

    const [fromClass, toClass, fromSession] = await Promise.all([
      prisma.class.findUnique({
        where: { id: fromClassIdNumber },
      }),
      toClassIdNumber
        ? prisma.class.findUnique({
            where: { id: toClassIdNumber },
          })
        : Promise.resolve(null),
      prisma.academicSession.findUnique({
        where: { id: fromSessionIdNumber },
      }),
    ]);

    if (!fromClass) {
      return res.status(404).json({
        message: "Source class not found",
      });
    }

    if (toClassIdNumber !== null && !toClass) {
      return res.status(404).json({
        message: "Target class not found",
      });
    }

    if (!fromSession) {
      return res.status(404).json({
        message: "Source academic session not found",
      });
    }

    const nextClassMap = {
      JSS1: "JSS2",
      JSS2: "JSS3",
      JSS3: "SS1",
      SS1: "SS2",
      SS2: "SS3",
    };

    const classNamePattern = /^(JSS[1-3]|SS[1-3])([A-Z])$/;

    const fromMatch = fromClass.name.match(classNamePattern);

    if (!fromMatch) {
      return res.status(400).json({
        message:
          "Source class must use a stream-based name such as JSS1A or SS2B",
      });
    }

    const expectedNextLevel = nextClassMap[fromMatch[1]];

    if (!expectedNextLevel) {
      if (toClassIdNumber !== null) {
        return res.status(400).json({
          message: "SS3 students graduate and must not have a target class",
        });
      }
    } else {
      if (!toClass) {
        return res.status(400).json({
          message: "A target class is required for this promotion",
        });
      }

      const toMatch = toClass.name.match(classNamePattern);

      if (!toMatch) {
        return res.status(400).json({
          message:
            "Target class must use a stream-based name such as JSS2A or SS3B",
        });
      }

      if (toMatch[1] !== expectedNextLevel || toMatch[2] !== fromMatch[2]) {
        return res.status(400).json({
          message: `Invalid promotion target. ${fromClass.name} must promote to ${expectedNextLevel}${fromMatch[2]}`,
        });
      }
    }

    const existingPromotion = await prisma.promotion.findUnique({
      where: {
        fromClassId_fromSessionId: {
          fromClassId: fromClassIdNumber,
          fromSessionId: fromSessionIdNumber,
        },
      },
    });

    if (existingPromotion) {
      return res.status(409).json({
        message:
          "Promotion has already been prepared for this class and academic session",
      });
    }

    const placements = await prisma.studentClassPlacement.findMany({
      where: {
        classId: fromClassIdNumber,
        academicSessionId: fromSessionIdNumber,
      },
      include: {
        student: true,
      },
      orderBy: {
        studentId: "asc",
      },
    });

    const students = placements.map((placement) => placement.student);

    const { promotion, decisionsCreated } = await prisma.$transaction(
      async (tx) => {
        const promotion = await tx.promotion.create({
          data: {
            fromClassId: fromClassIdNumber,
            toClassId: toClassIdNumber,
            fromSessionId: fromSessionIdNumber,
          },
        });

        const decisions = await tx.promotionDecision.createMany({
          data: students.map((student) => ({
            promotionId: promotion.id,
            studentId: student.id,
            decision: fromMatch[1] === "SS3" ? "GRADUATE" : "PROMOTE",
          })),
        });

        return {
          promotion,
          decisionsCreated: decisions.count,
        };
      },
    );

    return res.status(201).json({
      message: "Promotion prepared successfully",
      promotion,
      decisionsCreated,
      fromClass,
      fromSession,
      toClass,
      students,
    });
  } catch (error) {
    console.error("Error preparing promotion:", error);

    return res.status(500).json({
      message: "Failed to prepare promotion",
    });
  }
};

export const updatePromotionDecision = async (req, res) => {
  try {
    const { promotionId, studentId, decision } = req.body;

    const promotionIdNumber = Number(promotionId);
    const studentIdNumber = Number(studentId);

    if (
      !Number.isInteger(promotionIdNumber) ||
      promotionIdNumber < 1 ||
      !Number.isInteger(studentIdNumber) ||
      studentIdNumber < 1
    ) {
      return res.status(400).json({
        message: "Invalid promotion or student ID",
      });
    }

    if (!["PROMOTE", "REPEAT", "GRADUATE"].includes(decision)) {
      return res.status(400).json({
        message: "Decision must be PROMOTE, REPEAT, or GRADUATE",
      });
    }

    const promotion = await prisma.promotion.findUnique({
      where: {
        id: promotionIdNumber,
      },
      include: {
        fromClass: true,
      },
    });

    if (!promotion) {
      return res.status(404).json({
        message: "Promotion not found",
      });
    }

    if (promotion.finalizedAt || promotion.appliedAt) {
      return res.status(409).json({
        message: "Promotion decisions cannot be changed after finalization",
      });
    }

    const classNamePattern = /^(JSS[1-3]|SS[1-3])([A-Z])$/;
    const fromMatch = promotion.fromClass.name.match(classNamePattern);

    if (!fromMatch) {
      return res.status(400).json({
        message: "Invalid source class name",
      });
    }

    const isSS3 = fromMatch[1] === "SS3";

    if (isSS3 && decision !== "GRADUATE") {
      return res.status(400).json({
        message: "SS3 students can only be marked for graduation",
      });
    }

    if (!isSS3 && decision === "GRADUATE") {
      return res.status(400).json({
        message: "Only SS3 students can be marked for graduation",
      });
    }

    const promotionDecision = await prisma.promotionDecision.findUnique({
      where: {
        promotionId_studentId: {
          promotionId: promotionIdNumber,
          studentId: studentIdNumber,
        },
      },
    });

    if (!promotionDecision) {
      return res.status(404).json({
        message: "Promotion decision not found",
      });
    }

    const updatedDecision = await prisma.promotionDecision.update({
      where: {
        promotionId_studentId: {
          promotionId: promotionIdNumber,
          studentId: studentIdNumber,
        },
      },
      data: {
        decision,
      },
    });

    return res.status(200).json({
      message: "Promotion decision updated successfully",
      decision: updatedDecision,
    });
  } catch (error) {
    console.error("Error updating promotion decision:", error);

    return res.status(500).json({
      message: "Failed to update promotion decision",
    });
  }
};

export const finalizePromotion = async (req, res) => {
  try {
    const promotionId = Number(req.body.promotionId);

    if (!Number.isInteger(promotionId) || promotionId < 1) {
      return res.status(400).json({
        message: "Invalid promotion ID",
      });
    }

    const promotion = await prisma.promotion.findUnique({
      where: {
        id: promotionId,
      },
      include: {
        fromClass: true,
        decisions: true,
      },
    });

    if (!promotion) {
      return res.status(404).json({
        message: "Promotion not found",
      });
    }

    if (promotion.finalizedAt || promotion.appliedAt) {
      return res.status(409).json({
        message: "Promotion has already been finalized or applied",
      });
    }

    if (promotion.decisions.length === 0) {
      return res.status(409).json({
        message: "Promotion has no student decisions",
      });
    }

    const placements = await prisma.studentClassPlacement.findMany({
      where: {
        classId: promotion.fromClassId,
        academicSessionId: promotion.fromSessionId,
      },
      select: {
        studentId: true,
      },
    });

    const placementStudentIds = new Set(
      placements.map((placement) => placement.studentId),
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
      placementStudentIds.size === 0
    ) {
      return res.status(409).json({
        message:
          "Promotion decisions must match the historical student roster for this class and academic session.",
      });
    }

    const classNamePattern = /^(JSS[1-3]|SS[1-3])([A-Z])$/;
    const fromMatch = promotion.fromClass.name.match(classNamePattern);

    if (!fromMatch) {
      return res.status(400).json({
        message: "Invalid source class name",
      });
    }

    const isSS3 = fromMatch[1] === "SS3";

    if (isSS3 && promotion.toClassId !== null) {
      return res.status(409).json({
        message: "SS3 graduation records must not have a target class",
      });
    }

    if (!isSS3 && !promotion.toClassId) {
      return res.status(409).json({
        message: "A target class is required for this promotion",
      });
    }

    const hasInvalidDecision = promotion.decisions.some((decision) =>
      isSS3
        ? decision.decision !== "GRADUATE"
        : !["PROMOTE", "REPEAT"].includes(decision.decision),
    );

    if (hasInvalidDecision) {
      return res.status(409).json({
        message: isSS3
          ? "All SS3 students must have a GRADUATE decision"
          : "Only PROMOTE and REPEAT decisions are allowed for this class",
      });
    }

    const result = await prisma.promotion.updateMany({
      where: {
        id: promotionId,
        finalizedAt: null,
        appliedAt: null,
      },
      data: {
        finalizedAt: new Date(),
        finalizedById: req.user.userId,
      },
    });

    if (result.count === 0) {
      return res.status(409).json({
        message: "Promotion has already been finalized or applied",
      });
    }

    const finalizedPromotion = await prisma.promotion.findUnique({
      where: {
        id: promotionId,
      },
    });

    return res.status(200).json({
      message: "Promotion finalized successfully",
      promotion: finalizedPromotion,
      studentsFinalized: promotion.decisions.length,
    });
  } catch (error) {
    console.error("Error finalizing promotion:", error);

    return res.status(500).json({
      message: "Failed to finalize promotion",
    });
  }
};

export const getPromotion = async (req, res) => {
  try {
    const fromClassId = Number(req.query.fromClassId);
    const fromSessionId = Number(req.query.fromSessionId);

    if (
      !Number.isInteger(fromClassId) ||
      fromClassId < 1 ||
      !Number.isInteger(fromSessionId) ||
      fromSessionId < 1
    ) {
      return res.status(400).json({
        message: "Valid source class and academic session IDs are required",
      });
    }

    const promotion = await prisma.promotion.findUnique({
      where: {
        fromClassId_fromSessionId: {
          fromClassId,
          fromSessionId,
        },
      },
      include: {
        fromClass: true,
        toClass: true,
        fromSession: true,
        decisions: {
          include: {
            student: true,
          },
          orderBy: {
            studentId: "asc",
          },
        },
      },
    });

    if (!promotion) {
      return res.status(404).json({
        message: "No promotion has been prepared for this class and session",
      });
    }

    return res.status(200).json(promotion);
  } catch (error) {
    console.error("Error fetching promotion:", error);

    return res.status(500).json({
      message: "Failed to fetch promotion",
    });
  }
};
