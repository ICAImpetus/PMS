import mongoose from "mongoose";

// Attendant
const attendantSchema = new mongoose.Schema(
  {
    attendantName: String,
    attendantMobile: String,
  },
  { _id: false }
);

// Dynamic Feedback Question Response Schema
const feedbackQuestionSchema = new mongoose.Schema(
  {
    questionId: {
      type: String,
      required: true,
      trim: true,
    },
    questionText: {
      type: String,
      required: true,
    },
    rating: {
      type: Number, // Use Number since ratings are numeric (1, 2, 3, 4, 5)
      min: 1,
      max: 5,
    },
  },
  { _id: false }
);

export const FilledFormSchema = new mongoose.Schema(
  {
    // Form versioning & historical tracking
    formStatus: String,

    version: {
      type: Number,
      default: 1,
      index: true,
    },

    isArchived: {
      type: Boolean,
      default: false,
      index: true,
    },

    oldformId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "FilledForms",
      index: true,
    },

    changesLog: [
      {
        field: String,
        oldValue: mongoose.Schema.Types.Mixed,
        newValue: mongoose.Schema.Types.Mixed,
        _id: false, // Prevents generating unnecessary sub-document IDs
      },
    ],
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminAgentSchema",
    },
    reviewedAt: Date,

    errorCount: Number,

    formType: {
      type: String,
      index: true,
    },
    branchId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Branch",
      required: true,
      index: true,
    },


    agentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdminAgentSchema",
    },

    doctor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Doctor",
      index: true,
    },

    department: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Department",
    },

    agentName: String,
    purpose: { type: String, index: true },
    callStatus: {
      type: String,
      trim: true,
      lowercase: true,
    },
    useForFollowup: {
      type: Boolean,
      default: false,
    },
    appointmentStatus: {
      type: String,
      default: "",
    },
    followupStatus: {
      type: String,
      lowercase: true,
      enum: ["pending", "completed"],
      default: null,
    },

    followupMarkCount: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },

    formData: {
      typeOfDisease: String,
      callerType: String,
      referenceFrom: String,
      refDoctorName: String,
      refHospitalName: String,
      refHospitalLocation: String,
      location: String,
      leadGeneration: String,
      followupmade: String,
      followupDateTime: Date,


      bookSlot: {
        type: Object,
        default: null,
      },
      patientDetails: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Patient",
      },

      attendantDetails: attendantSchema,
      missedConnectionStatus: String,

      informativeTopic: String,
      informativeDetailsShared: String,

      feedbackType: String,
      noFeedbackRemarks: String,
      notConnectedRemarks: String,

      opdNumber: String,
      marketingCampaignName: String,
      marketingDetailsShared: String,


      remarks: String,
      callBack: String,
      callDropReason: String,
      connected: String,
      disconnectionReason: String,

      diagnosisOrTestName: String,
      surgeryName: String,
      healthPackageName: String,
      healthSchemeName: String,
      reportName: String,
      issue: String,

      ambulanceLocation: String,
      ambulanceShared: String,

      govertHealthSchemeName: String,
      nonGovtHealthSchemeName: String,

      followupType: String,
      status: String,
      detailsShared: String,

      dateTime: Date,

      // Lead / Source tracking
      source: String,
      lead: String,
      connectionStatus: String,

      // Dynamic Feedback Block
      feedback: {
        feedbackType: String,
        ipdNumber: String,
        opdNumber: String,
        questions: [feedbackQuestionSchema],
      },

      appointmentSlot: {
        date: {
          type: Date,
          index: true,
        },
        slotId: {
          type: mongoose.Schema.Types.ObjectId,
        },
        start: String,
        end: String,
      },
      patientArrivalTime: {
        type: String,
        default: "",
      },

      isCancelApp: {
        type: Boolean,
      },
      cancelReason: String,
    },

    uploadedDate: Date,
    isDeleted: { type: Boolean, index: true, default: false },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

export const FormStatus = {
  PENDING: "PENDING",
  ARCHIVED: "ARCHIVED",
  APPROVED: "APPROVED",
  NOTAPPROVED: "NOTAPPROVED",
  REJECTED: "REJECTED",
  ERRORFORM: "ERRORFORM",
}