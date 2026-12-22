import mongoose from "mongoose";

// 1. Release Notes & Metadata Model
export const appReleaseSchema = new mongoose.Schema(
    {
        version: { type: String, required: true, unique: true, index: true },
        title: { type: String },
        targetRoles: [{ type: String }],
        maxReminders: { type: Number, default: 5 },
        isActive: { type: Boolean, default: true, index: true },
        expiresAt: { type: Date },
        modules: [
            {
                name: { type: String },
                code: { type: String },

                description: { type: String },
                _id: false,
            },
        ],
    },
    { timestamps: true }
);