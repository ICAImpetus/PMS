import mongoose from "mongoose";
export const userReleaseAckSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "AdminAgentSchema",
            required: true,
        },
        releaseId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "AppRelease",
            required: true,
        },
        ackCount: {
            type: Number,
            default: 0,
            min: 0,
            max: 5,
        }
    },
    { timestamps: true }
);