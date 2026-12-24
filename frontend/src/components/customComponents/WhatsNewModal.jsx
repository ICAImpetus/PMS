import React, { useEffect, useContext, useState } from "react";
import {
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    Box,
    Typography,
    Button,
    Chip,
    TextField,
    Checkbox,
    FormControlLabel,
    Divider,
} from "@mui/material";
import RocketLaunchRoundedIcon from "@mui/icons-material/RocketLaunchRounded";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import LockRoundedIcon from "@mui/icons-material/LockRounded";

import { useApi } from "../../api/useApi";
import { commonRoutes } from "../../api/apiService";
import HospitalContext from "../../contexts/HospitalContexts";

export const SESSION_RELEASE_ACK_KEY = "app_release_ack_session_v1";

const TAG_STYLES = {
    NEW: { bg: "rgba(22, 163, 74, 0.12)", color: "#15803d" },
    IMPROVED: { bg: "rgba(10, 75, 182, 0.12)", color: "#0a4bb6" },
    FIXED: { bg: "rgba(234, 88, 12, 0.12)", color: "#c2410c" },
};

const WhatsNewModal = () => {
    const { request: checkRelease } = useApi(commonRoutes.checkUserReleaseStatus);
    const { request: acknowledgeRelease, error: acknowledgeError } = useApi(commonRoutes.acknowledgeRelease);

    const [open, setOpen] = useState(false);
    const [release, setRelease] = useState(null);
    const [currentCount, setCurrentCount] = useState(0);
    const [maxLimit, setMaxLimit] = useState(5);
    const [isChecked, setIsChecked] = useState(false);
    const [feedback, setFeedback] = useState("");
    const [submitting, setSubmitting] = useState(false);


    const {
        selectedHostpital,
        selectedBranch,
    } = useContext(HospitalContext);


    useEffect(() => {
        if (!selectedHostpital || !selectedBranch) return;

        // 1. Check karein ki sessionStorage empty hai ya nahi
        let ackedInSession = [];
        try {
            const rawSession = sessionStorage.getItem(SESSION_RELEASE_ACK_KEY);
            ackedInSession = rawSession ? JSON.parse(rawSession) : [];
        } catch {
            ackedInSession = [];
        }

        // 2. Agar sessionStorage empty nahi hai (already acknowledged in this login), toh return kar dein
        if (Array.isArray(ackedInSession) && ackedInSession.length > 0) {
            return;
        }

        // 3. Session empty hone par hi API call karein
        const fetchRelease = async () => {
            try {
                const res = await checkRelease(selectedHostpital, selectedBranch);
                if (res?.showPopup && res?.release) {
                    setRelease(res.release);
                    setCurrentCount(res.currentCount || 0);
                    setMaxLimit(res.maxLimit || 5);
                    setOpen(true);
                    onBlockingChange?.(true);
                }
            } catch (err) {
                console.error("Failed to check app release:", err);
            }
        };

        fetchRelease();
    }, [selectedHostpital, selectedBranch]);

    // Backdrop click ya ESC key se band hone se rokne ke liye
    const handleStrictClose = (event, reason) => {
        if (reason === "backdropClick" || reason === "escapeKeyDown") {
            return; // Kuch mat karein — user ko acknowledge karna hi padega
        }
    };

    const handleAcknowledge = async () => {
        if (!release?._id || !isChecked) return;

        setSubmitting(true);
        try {
            const res = await acknowledgeRelease(selectedHostpital, selectedBranch, release._id);

            if (res?.data?.success || res?.success) {
                const ackedInSession = JSON.parse(
                    sessionStorage.getItem(SESSION_RELEASE_ACK_KEY) || "[]"
                );
                sessionStorage.setItem(
                    SESSION_RELEASE_ACK_KEY,
                    JSON.stringify([...new Set([...ackedInSession, release.version])])
                );

                setOpen(false);

            }


            // onBlockingChange?.(false); // Screen unlock karein
        } catch (err) {
            console.error("Acknowledge error:", err);
            toast.error("Failed to acknowledge the release. Please try again.");
        } finally {
            setSubmitting(false);
        }
    };

    if (!release || !open) return null;

    return (
        <Dialog
            open={open}
            onClose={handleStrictClose}
            maxWidth="lg"
            fullWidth
            disableEscapeKeyDown
            sx={{
                // Floating notifications (99999) se bhi upar rakhne ke liye
                zIndex: 120000,
            }}
            slotProps={{
                backdrop: {
                    sx: {
                        backgroundColor: "rgba(15, 23, 42, 0.72)",
                        backdropFilter: "blur(6px)", // Peeche ka dashboard blur aur completely unclickable
                    },
                },
            }}
            PaperProps={{
                sx: {
                    borderRadius: 3.5,
                    p: 0.5,
                    transform: "translateY(-8px)",
                    boxShadow: "0 30px 70px rgba(0, 0, 0, 0.45)",
                    border: "1px solid rgba(255, 255, 255, 0.2)",
                },
            }}
        >
            {/* Top Mandatory Banner */}
            <Box
                sx={{
                    mx: 5,
                    mt: 1.5,
                    px: 1.5,
                    py: 0.7,
                    borderRadius: 1.5,
                    backgroundColor: "#fff7ed",
                    border: "1px solid #fed7aa",
                    display: "flex",
                    alignItems: "center",
                    gap: 1,
                }}
            >
                <LockRoundedIcon sx={{ fontSize: 16, color: "#ea580c" }} />
                <Typography sx={{ fontSize: 12, fontWeight: 700, color: "#9a3412" }}>
                    Action Required: Please acknowledge the latest system updates to continue.
                </Typography>
            </Box>

            {/* Header */}
            <DialogTitle sx={{ pb: 1.5, pt: 1.5 }}>
                <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                        <Box
                            sx={{
                                width: 44,
                                height: 44,
                                borderRadius: 2.5,
                                backgroundColor: "rgba(10, 75, 182, 0.1)",
                                color: "#0a4bb6",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                flexShrink: 0,
                            }}
                        >
                            <RocketLaunchRoundedIcon />
                        </Box>
                        <Box>
                            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                                <Typography variant="h6" sx={{ fontWeight: 800, fontSize: 18 }}>
                                    System Update
                                </Typography>
                                <Chip
                                    label={release.version}
                                    size="small"
                                    sx={{
                                        height: 20,
                                        fontWeight: 800,
                                        fontSize: 11,
                                        backgroundColor: "#0a4bb6",
                                        color: "#fff",
                                    }}
                                />
                            </Box>
                            <Typography variant="body2" sx={{ color: "#64748b", fontSize: 13 }}>
                                {release.title}
                            </Typography>
                        </Box>
                    </Box>

                    <Chip
                        label={`Login ${currentCount + 1} of ${maxLimit}`}
                        size="small"
                        sx={{
                            fontWeight: 800,
                            fontSize: 11,
                            backgroundColor: "#fef2f2",
                            color: "#dc2626",
                            border: "1px solid #fecaca",
                            flexShrink: 0,
                        }}
                    />
                </Box>
            </DialogTitle>

            <Divider />

            {/* Updated Modules List */}
            <DialogContent sx={{ py: 2, maxHeight: "52vh" }}>
                <Typography
                    sx={{
                        fontSize: 11,
                        fontWeight: 800,
                        textTransform: "uppercase",
                        letterSpacing: 0.8,
                        color: "#475569",
                        mb: 1.5,
                    }}
                >
                    Updated Modules & Features
                </Typography>

                <Box sx={{ display: "flex", flexDirection: "column", gap: 1.4, mb: 2.5 }}>
                    {release.modules?.map((mod, idx) => {
                        const tagStyle = TAG_STYLES[mod.tag] || TAG_STYLES.NEW;
                        return (
                            <Box
                                key={idx}
                                sx={{
                                    p: 1.5,
                                    borderRadius: 2,
                                    backgroundColor: "#f8fafc",
                                    border: "1px solid #e2e8f0",
                                }}
                            >
                                <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.5 }}>
                                    <Chip
                                        label={mod.tag}
                                        size="small"
                                        sx={{
                                            height: 20,
                                            fontSize: 10,
                                            fontWeight: 800,
                                            backgroundColor: tagStyle.bg,
                                            color: tagStyle.color,
                                        }}
                                    />
                                    <Typography sx={{ fontWeight: 700, fontSize: 14, color: "#0f172a" }}>
                                        {mod.moduleName}
                                    </Typography>
                                </Box>
                                <Typography sx={{ fontSize: 13, color: "#475569", lineHeight: 1.45 }}>
                                    {mod.description}
                                </Typography>
                            </Box>
                        );
                    })}
                </Box>

                {/* Mandatory Acknowledgment Checkbox + Input */}
                <Box
                    sx={{
                        p: 1.5,
                        borderRadius: 2,
                        backgroundColor: "#f0fdf4",
                        border: "1px solid #86efac",
                    }}
                >
                    <FormControlLabel
                        control={
                            <Checkbox
                                checked={isChecked}
                                onChange={(e) => setIsChecked(e.target.checked)}
                                color="success"
                            />
                        }
                        label={
                            <Typography sx={{ fontSize: 13, fontWeight: 700, color: "#166534" }}>
                                I have read and understood the latest updates.
                            </Typography>
                        }
                    />


                </Box>
            </DialogContent>


            {acknowledgeError && (
                <Box
                    sx={{
                        px: 3,
                        py: 1.5,
                        backgroundColor: "#fef2f2",
                        borderTop: "1px solid #fecaca",
                    }}
                >
                    <Typography sx={{ fontSize: 13, fontWeight: 700, color: "#b91c1c" }}>
                        {acknowledgeError.message || "An error occurred while acknowledging the release."}
                    </Typography>
                </Box>
            )}


            <Divider />

            {/* Submit Action */}
            <DialogActions sx={{ px: 3, py: 1.5 }}>
                <Button
                    fullWidth
                    variant="contained"
                    disabled={!isChecked || submitting || Boolean(acknowledgeError)}
                    startIcon={<CheckCircleRoundedIcon />}
                    onClick={handleAcknowledge}
                    sx={{
                        textTransform: "none",
                        fontWeight: 700,
                        py: 1.1,
                        borderRadius: 2,
                        fontSize: 14,
                        backgroundColor: "#0a4bb6",
                        "&:hover": { backgroundColor: "#083a8e" },
                    }}
                >
                    {submitting
                        ? "Saving Acknowledgment..."
                        : `Acknowledge & Unlock Dashboard (${currentCount + 1}/${maxLimit})`}
                </Button>
            </DialogActions>
        </Dialog>
    );
};

export default WhatsNewModal;