import prisma from "../lib/prisma.js";

export const getTerms = async (req, res) => {
  try {
    const academicSessionId = Number(req.query.academicSessionId);

    if (!Number.isInteger(academicSessionId) || academicSessionId < 1) {
      return res.status(400).json({
        message: "A valid academic session ID is required",
      });
    }

    const terms = await prisma.term.findMany({
      where: {
        academicSessionId,
      },
      orderBy: {
        id: "asc",
      },
    });

    return res.status(200).json(terms);
  } catch (error) {
    console.error("Error fetching terms:", error);

    return res.status(500).json({
      message: "Failed to fetch terms",
    });
  }
};

// Activate the next academic term.
export const activateTerm = async (req, res) => {
  try {
    const termId = Number(req.body.termId);

    if (!Number.isInteger(termId) || termId < 1) {
      return res.status(400).json({
        message: "A valid term ID is required",
      });
    }

    const result = await prisma.$transaction(async (tx) => {
      const term = await tx.term.findUnique({
        where: {
          id: termId,
        },
        include: {
          academicSession: true,
        },
      });

      if (!term) {
        throw new Error("TERM_NOT_FOUND");
      }

      if (term.academicSession.status !== "ACTIVE") {
        throw new Error("SESSION_NOT_ACTIVE");
      }

      if (term.status !== "UPCOMING") {
        throw new Error("TERM_NOT_UPCOMING");
      }

      const termOrder = {
        "First Term": 1,
        "Second Term": 2,
        "Third Term": 3,
      };

      const targetOrder = termOrder[term.name];

      if (!targetOrder || targetOrder === 1) {
        throw new Error("INVALID_TERM_TRANSITION");
      }

      const previousTermName = targetOrder === 2 ? "First Term" : "Second Term";

      const previousTerm = await tx.term.findUnique({
        where: {
          academicSessionId_name: {
            academicSessionId: term.academicSessionId,
            name: previousTermName,
          },
        },
      });

      if (!previousTerm || previousTerm.status !== "ACTIVE") {
        throw new Error("PREVIOUS_TERM_NOT_ACTIVE");
      }

      // Find placements belonging to students who were already enrolled
      // before the term being activated.
      const earlierTermNames =
        targetOrder === 2 ? ["First Term"] : ["First Term", "Second Term"];

      const earlierTerms = await tx.term.findMany({
        where: {
          academicSessionId: term.academicSessionId,
          name: {
            in: earlierTermNames,
          },
        },
      });

      if (earlierTerms.length !== earlierTermNames.length) {
        throw new Error("EARLIER_TERMS_NOT_FOUND");
      }

      const earlierTermIds = earlierTerms.map((item) => item.id);

      const placements = await tx.studentClassPlacement.findMany({
        where: {
          academicSessionId: term.academicSessionId,
          startingTermId: {
            in: earlierTermIds,
          },
        },
        select: {
          classId: true,
        },
        distinct: ["classId"],
      });

      const classIds = placements.map((placement) => placement.classId);

      if (classIds.length === 0) {
        throw new Error("NO_RELEVANT_STUDENTS");
      }

      // Every relevant class must have published its previous term results.
      const publications = await tx.resultPublication.findMany({
        where: {
          academicSessionId: term.academicSessionId,
          termId: previousTerm.id,
          classId: {
            in: classIds,
          },
          publishedAt: {
            not: null,
          },
        },
        select: {
          classId: true,
        },
      });

      const publishedClassIds = new Set(
        publications.map((publication) => publication.classId),
      );

      const missingPublication = classIds.some(
        (classId) => !publishedClassIds.has(classId),
      );

      if (missingPublication) {
        throw new Error("PREVIOUS_TERM_RESULTS_NOT_PUBLISHED");
      }

      // Complete the previous term.
      const completed = await tx.term.updateMany({
        where: {
          id: previousTerm.id,
          status: "ACTIVE",
        },
        data: {
          status: "COMPLETED",
        },
      });

      if (completed.count !== 1) {
        throw new Error("PREVIOUS_TERM_TRANSITION_FAILED");
      }

      // Activate the requested term.
      const activated = await tx.term.updateMany({
        where: {
          id: termId,
          status: "UPCOMING",
        },
        data: {
          status: "ACTIVE",
        },
      });

      if (activated.count !== 1) {
        throw new Error("TERM_ACTIVATION_FAILED");
      }

      return {
        previousTerm: previousTermName,
        activatedTerm: term.name,
      };
    });

    return res.status(200).json({
      message: `${result.activatedTerm} activated successfully`,
      ...result,
    });
  } catch (error) {
    console.error("Error activating term:", error);

    const errors = {
      TERM_NOT_FOUND: [404, "Term not found"],
      SESSION_NOT_ACTIVE: [409, "The academic session is not active"],
      TERM_NOT_UPCOMING: [409, "Only an upcoming term can be activated"],
      INVALID_TERM_TRANSITION: [400, "Invalid term activation request"],
      PREVIOUS_TERM_NOT_ACTIVE: [409, "The previous term must be active"],
      EARLIER_TERMS_NOT_FOUND: [409, "Required earlier terms were not found"],
      NO_RELEVANT_STUDENTS: [409, "No relevant student placements were found"],
      PREVIOUS_TERM_RESULTS_NOT_PUBLISHED: [
        409,
        "Previous term results must be published for every relevant class first",
      ],
      PREVIOUS_TERM_TRANSITION_FAILED: [
        409,
        "Could not complete the previous term",
      ],
      TERM_ACTIVATION_FAILED: [409, "Could not activate the requested term"],
    };

    if (errors[error.message]) {
      const [status, message] = errors[error.message];

      return res.status(status).json({ message });
    }

    return res.status(500).json({
      message: "Failed to activate term",
    });
  }
};

// Activate result entry separately from academic term activation.
export const activateResultEntry = async (req, res) => {
  try {
    const termId = Number(req.body.termId);

    if (!Number.isInteger(termId) || termId < 1) {
      return res.status(400).json({
        message: "A valid term ID is required",
      });
    }

    const term = await prisma.term.findUnique({
      where: {
        id: termId,
      },
      include: {
        academicSession: true,
      },
    });

    if (!term) {
      return res.status(404).json({
        message: "Term not found",
      });
    }

    if (term.status !== "ACTIVE" || term.academicSession.status !== "ACTIVE") {
      return res.status(409).json({
        message: "Result entry can only be activated for the active term",
      });
    }

    if (term.resultEntryActivatedAt) {
      return res.status(409).json({
        message: "Result entry has already been activated for this term",
      });
    }

    const activatedAt = new Date();

    const result = await prisma.term.updateMany({
      where: {
        id: termId,
        resultEntryActivatedAt: null,
        status: "ACTIVE",
      },
      data: {
        resultEntryActivatedAt: activatedAt,
        resultEntryActivatedById: req.user.userId,
      },
    });

    if (result.count !== 1) {
      return res.status(409).json({
        message:
          "Result entry has already been activated or the term is no longer active",
      });
    }

    const updatedTerm = await prisma.term.findUnique({
      where: {
        id: termId,
      },
    });

    return res.status(200).json({
      message: "Result entry activated successfully",
      term: updatedTerm,
    });
  } catch (error) {
    console.error("Error activating result entry:", error);

    return res.status(500).json({
      message: "Failed to activate result entry",
    });
  }
};
