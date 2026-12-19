import React, { useContext, useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import moment from "moment";
import {
  Box,
  Paper,
  Typography,
  IconButton,
  Button,
  Chip,
} from "@mui/material";

import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import EventAvailableRoundedIcon from "@mui/icons-material/EventAvailableRounded";
import FollowTheSignsRoundedIcon from "@mui/icons-material/FollowTheSignsRounded";
import CheckCircleOutlineRoundedIcon from "@mui/icons-material/CheckCircleOutlineRounded";

import { useApi } from "../../../api/useApi";
import { commonRoutes } from "../../../api/apiService";
import HospitalContext from "../../../contexts/HospitalContexts";

// ─── Storage & Limit Config ────────────────────────────────────────────────
const MAX_FOLLOWUP_MARKS = 5;
const SESSION_MARKED_KEY = "notif_session_marked_v1";

const getSessionMarked = () => {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_MARKED_KEY)) || [];
  } catch {
    return [];
  }
};

// ─── helpers ───────────────────────────────────────────────────────────────

/**
- Returns true if the given date string / Date is today (local time).
 */
const isToday = (dateVal) => {
  if (!dateVal) return false;
  if (typeof dateVal === "object" && !(dateVal instanceof Date)) {
    dateVal = dateVal.date || dateVal.dateTime || dateVal.startDate;
  }
  if (!dateVal) return false;
  const m = moment(dateVal);
  return m.isValid() && m.isSame(moment(), "day");
};

/**
- Returns true if the given date string / Date was 3 or more days ago (local time).
 */
const is3DaysAgo = (dateVal) => {
  if (!dateVal) return false;
  if (typeof dateVal === "object" && !(dateVal instanceof Date)) {
    dateVal = dateVal.date || dateVal.dateTime || dateVal.startDate;
  }
  if (!dateVal) return false;
  const m = moment(dateVal);
  if (!m.isValid()) return false;
  const diffDays = moment().startOf("day").diff(m.clone().startOf("day"), "days");
  return diffDays >= 3;
};

/**
- Formats a Date-like value or slot string into HH:MM AM/PM string.
 */
const fmtTime = (dateVal, slotStr) => {
  if (slotStr) return slotStr;
  if (!dateVal) return "";
  const m = moment(dateVal);
  return m.isValid() ? m.format("hh:mm A") : "";
};

// ─── notification card configs ──────────────────────────────────────────────

const APPOINTMENT_CONFIG = {
  type: "TODAY'S APPOINTMENT",
  color: "#0a4bb6",
  bgColor: "rgba(10, 75, 182, 0.10)",
  icon: <EventAvailableRoundedIcon />,
};

const FOLLOWUP_CONFIG = {
  type: "PENDING FOLLOW-UP",
  color: "#dc2626",
  bgColor: "rgba(220, 38, 38, 0.10)",
  icon: <FollowTheSignsRoundedIcon />,
};

// ─── FETCH INTERVAL (ms) ────────────────────────────────────────────────────
const FETCH_INTERVAL_MS = 60 * 1000; // re-fetch every 1 min

// ─── display timings ────────────────────────────────────────────────────────
const DISPLAY_INTERVAL_MS = 2200;   // gap between each popup
const DISPLAY_DURATION_MS = 6500;  // how long each popup stays visible
const MAX_VISIBLE = 4;

// ────────────────────────────────────────────────────────────────────────────

const FloatingNewsNotifications = ({
  interval = DISPLAY_INTERVAL_MS,
  duration = DISPLAY_DURATION_MS,
  maxVisible = MAX_VISIBLE,
  onNotificationClick,
}) => {
  const { selectedHostpital, selectedBranch, branches, analytics } = useContext(HospitalContext);

  const { request: getFilledForms } = useApi(commonRoutes.getFilledForms);
  // 👇 Apne backend route ka naam yahan update karein (e.g. commonRoutes.markFollowupNotification)
  const { request: markFollowupApi } = useApi(commonRoutes.markFollowupNotification);

  // All built notification objects
  const [allNotifications, setAllNotifications] = useState([]);

  // Currently shown queue
  const [queue, setQueue] = useState([]);

  // Current login session mein mark kiye gaye cards ki list
  const [sessionMarked, setSessionMarked] = useState(getSessionMarked);

  const nextIndexRef = useRef(0);
  const removeTimersRef = useRef([]);

  // ── fetch & build notifications ──────────────────────────────────────────
  const fetchNotifications = useCallback(async () => {
    let rawForms = [];

    // Determine target branches (all assigned branches if available, else selected branch)
    const targetBranches =
      Array.isArray(branches) && branches.length > 0
        ? branches.map((b) => b._id || b)
        : [selectedBranch].filter(Boolean);

    if (selectedHostpital || targetBranches.length > 0) {
      try {
        if (targetBranches.length > 0) {
          const fetchPromises = targetBranches.map((bId) =>
            getFilledForms(
              1,
              selectedHostpital || null,
              bId,
              null,
              null,
              "",
              "All",
              null,
              "all",
              false
            )
          );
          const results = await Promise.all(fetchPromises);
          results.forEach((res) => {
            let list = [];
            if (Array.isArray(res?.data)) list = res.data;
            else if (Array.isArray(res?.forms)) list = res.forms;
            else if (Array.isArray(res)) list = res;
            else if (Array.isArray(res?.data?.data)) list = res.data.data;
            rawForms.push(...list);
          });
        } else {
          const res = await getFilledForms(
            1,
            selectedHostpital || null,
            null,
            null,
            null,
            "",
            "All",
            null,
            "all",
            false
          );
          if (Array.isArray(res?.data)) rawForms = res.data;
          else if (Array.isArray(res?.forms)) rawForms = res.forms;
          else if (Array.isArray(res)) rawForms = res;
          else if (Array.isArray(res?.data?.data)) rawForms = res.data.data;
        }
      } catch (err) {
        console.error("FloatingNewsNotifications fetch error:", err);
      }
    }

    const notifications = [];
    const seenKeys = new Set();

    const pushNotification = (config, message, followupMarkCount, key, details = {}) => {
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      notifications.push({
        ...config,
        followupMarkCount,
        notificationKey: key,
        message,
        ...details,
      });
    };

    // 2. Process filled forms from API
    rawForms.forEach((form) => {
      // Backend se aane wala count check karein (5 ya zyada ho toh skip karein)
      const markCount = Number(form?.followupMarkCount || 0);
      if (markCount >= MAX_FOLLOWUP_MARKS) return;

      const purpose = String(
        form?.purpose ||
        form?.formData?.purpose ||
        form?.POC ||
        form?.formType ||
        ""
      ).toLowerCase();

      const isAppointmentForm =
        purpose.includes("appointment") ||
        purpose === "" ||
        Boolean(form?.useForFollowup) ||
        Boolean(form?.formData?.useForFollowup) ||
        Boolean(form?.appointmentSlot || form?.formData?.appointmentSlot);

      const rawDate =
        form?.dateTime ||
        form?.formData?.dateTime ||
        form?.appointmentSlot?.date ||
        form?.formData?.appointmentSlot?.date ||
        form?.createdAt;
      form?.followupMarkCount

      const followupSt = String(
        form?.followupStatus ||
        form?.formData?.followupStatus ||
        ""
      ).toLowerCase();

      const patientName =
        form?.formData?.patientDetails?.patientName ||
        form?.patientName ||
        form?.formData?.patientName ||
        form?.formData?.name ||
        "Patient";

      const doctorName =
        form?.doctor?.name ||
        form?.doctorName ||
        form?.formData?.doctorName ||
        (typeof form?.doctor === "string" ? form.doctor : "");

      const agentName =
        form?.agentName ||
        form?.agentId?.name ||
        form?.agent?.name ||
        form?.formData?.agentName ||
        form?.formData?.agentDetails?.agentName ||
        "";

      const department =
        form?.department?.name ||
        form?.departmentName ||
        form?.formData?.department ||
        (typeof form?.department === "string" ? form.department : "");

      const slotStr =
        form?.appointmentSlot?.start && form?.appointmentSlot?.end
          ? `${form.appointmentSlot.start} - ${form.appointmentSlot.end}`
          : form?.formData?.appointmentSlot?.start && form?.formData?.appointmentSlot?.end
            ? `${form.formData.appointmentSlot.start} - ${form.formData.appointmentSlot.end}`
            : "";

      const timeStr = fmtTime(rawDate, slotStr);
      const agentTag = agentName ? ` (${agentName})` : "";
      const uniqueId = form?._id || `${patientName}-${rawDate}`;

      // Rule 1: Today's Appointment
      if (isAppointmentForm && isToday(rawDate)) {
        pushNotification(
          APPOINTMENT_CONFIG,
          `${patientName}${doctorName ? ` → Dr. ${doctorName}` : ""}${agentTag}${timeStr ? ` at ${timeStr}` : ""}`,
          form?.followupMarkCount || 0,
          `apt-${uniqueId}`,
          { appointmentTime: timeStr, formId: form?._id, markCount }
        );
      }

      // Rule 2: Today's Follow-up (Appointment was 3 or more days ago & followup is NOT completed)
      const isPendingFollowup =
        followupSt !== "completed" &&
        followupSt !== "done" &&
        followupSt !== "closed";

      if (isAppointmentForm && is3DaysAgo(rawDate) && isPendingFollowup) {
        pushNotification(
          FOLLOWUP_CONFIG,
          `Follow-up due for ${patientName}${department ? ` (${department})` : ""}${agentTag}`,
          form?.followupMarkCount || 0,
          `fol-${uniqueId}`,
          { formId: form?._id, markCount }
        );
      }
    });

    // 3. Supplementary check from HospitalContext analytics.latestAppointment
    if (Array.isArray(analytics?.latestAppointment)) {
      analytics.latestAppointment.forEach((apt) => {
        const markCount = Number(apt?.followupMarkCount || 0);
        if (markCount >= MAX_FOLLOWUP_MARKS) return;

        const rawDate = apt?.dateTime || apt?.appointmentSlot?.date || apt?.createdAt;
        const patientName = apt?.patientName || apt?.patientDetails?.patientName || "Patient";
        const doctorName = apt?.doctorName || apt?.doctor?.name || "";
        const agentName = apt?.agentName || apt?.agentId?.name || apt?.agent?.name || "";
        const slotStr = apt?.appointmentSlot
          ? `${apt.appointmentSlot.start} - ${apt.appointmentSlot.end}`
          : "";
        const timeStr = fmtTime(rawDate, slotStr);
        const agentTag = agentName ? ` (${agentName})` : "";
        const uniqueId = apt?._id || `${patientName}-${rawDate}`;

        if (isToday(rawDate)) {
          pushNotification(
            APPOINTMENT_CONFIG,
            `${patientName}${doctorName ? ` → Dr. ${doctorName}` : ""}${agentTag}${timeStr ? ` at ${timeStr}` : ""}`,
            `apt-${uniqueId}`,
            { appointmentTime: timeStr, formId: apt?._id, markCount }
          );
        }
      });
    }

    setAllNotifications(notifications);
    nextIndexRef.current = 0;
  }, [selectedHostpital, selectedBranch, branches, analytics, getFilledForms]);

  // Initial fetch + periodic re-fetch
  useEffect(() => {
    fetchNotifications();
    // vishal ne cooment kiya isko 
    // const id = setInterval(fetchNotifications, FETCH_INTERVAL_MS);
    // return () => clearInterval(id);
  }, []);

  // Active notifications: jo 5 count se kam hain aur current login session mein mark nahi hue hain
  const activeNotifications = allNotifications.filter(
    (item) =>
      (item.markCount || 0) < MAX_FOLLOWUP_MARKS &&
      !sessionMarked.includes(item.notificationKey)
  );

  // Hover pause state
  const [isHovered, setIsHovered] = useState(false);
  const isHoveredRef = useRef(false);

  const handleMouseEnter = () => {
    setIsHovered(true);
    isHoveredRef.current = true;
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    isHoveredRef.current = false;
  };

  // ── cycle through notifications and show them one-by-one ─────────────────
  useEffect(() => {
    if (!activeNotifications || activeNotifications.length === 0) {
      setQueue([]);
      return;
    }

    const addNotification = () => {
      // Pause adding new notifications while user is hovering to read
      if (isHoveredRef.current) return;

      const source =
        activeNotifications[nextIndexRef.current % activeNotifications.length];
      nextIndexRef.current += 1;

      const newNotification = {
        ...source,
        id: `${Date.now()}-${nextIndexRef.current}`,
      };

      setQueue((prev) => {
        if (prev.some((item) => item.notificationKey === newNotification.notificationKey)) {
          return prev;
        }
        const updated = [...prev, newNotification];
        return updated.slice(-maxVisible);
      });

      const scheduleRemove = () => {
        const timer = setTimeout(() => {
          if (isHoveredRef.current) {
            scheduleRemove();
          } else {
            setQueue((prev) =>
              prev.filter((item) => item.id !== newNotification.id)
            );
          }
        }, 1000);
        removeTimersRef.current.push(timer);
      };

      // Initial removal timer after duration
      const initialTimer = setTimeout(() => {
        if (isHoveredRef.current) {
          scheduleRemove();
        } else {
          setQueue((prev) =>
            prev.filter((item) => item.id !== newNotification.id)
          );
        }
      }, duration);

      removeTimersRef.current.push(initialTimer);
    };

    // Show first notification immediately
    addNotification();

    const intervalId = setInterval(addNotification, interval);

    return () => {
      clearInterval(intervalId);
      removeTimersRef.current.forEach(clearTimeout);
      removeTimersRef.current = [];
    };
  }, [activeNotifications.length, interval, duration, maxVisible]);

  const handleClose = (e, id) => {
    e.stopPropagation();
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  // ── Handler: "Baat Ho Gayi / Follow-up Done" ─────────────────────────────
  const handleMarkDone = async (e, item) => {
    e.stopPropagation(); // Card click ko trigger hone se rokne ke liye
    const key = item.notificationKey;

    // 1. Current login session mein mark karein taaki is login mein dobara na dikhe
    const updatedSession = [...new Set([...sessionMarked, key])];
    setSessionMarked(updatedSession);
    sessionStorage.setItem(SESSION_MARKED_KEY, JSON.stringify(updatedSession));

    // 2. Screen se turant hatayein aur local state mein count +1 karein
    setQueue((prev) => prev.filter((qItem) => qItem.notificationKey !== key));
    setAllNotifications((prev) =>
      prev
        .map((n) =>
          n.notificationKey === key
            ? { ...n, markCount: (n.markCount || 0) + 1 }
            : n
        )
        .filter((n) => (n.markCount || 0) < MAX_FOLLOWUP_MARKS)
    );

    // 3. Backend API ko call karke DB mein count increment karein (5 hone par backend completed kar dega)
    if (item.formId && typeof markFollowupApi === "function") {
      try {
        await markFollowupApi(selectedHostpital, selectedBranch, item.formId);
      } catch (err) {
        console.error("Error updating followup mark count in backend:", err);
      }
    }
  };

  // Nothing to show
  if (typeof document === "undefined" || queue.length === 0) return null;

  return createPortal(
    <>
      {/* Keyframes */}
      <style>
        {`
          @keyframes floatingNewsNotification {
            0% {
              bottom: -120px;
              opacity: 0;
              transform: translateY(30px) scale(0.96);
            }
            10% {
              opacity: 1;
            }
            20% {
              opacity: 1;
            }
            70% {
              bottom: 40vh;
              opacity: 1;
              transform: translateY(0) scale(1);
            }
            88% {
              opacity: 1;
            }
            100% {
              bottom: 45vh;
              opacity: 0;
              transform: translateY(-20px) scale(0.90);
            }
          }
        `}
      </style>

      {/* Overlay */}
      <Box
        sx={{
          position: "fixed",
          inset: 0,
          zIndex: 99999,
          pointerEvents: "none",
          overflow: "hidden",
        }}
      >
        {queue.map((item, index) => {
          const currentCount = item?.followupMarkCount || 0;

          return (
            <Paper
              key={item.id}
              elevation={10}
              onMouseEnter={handleMouseEnter}
              onMouseLeave={handleMouseLeave}
              onClick={() => onNotificationClick?.(item)}
              sx={{
                position: "fixed",
                right: 24,
                bottom: -120,
                width: {
                  xs: "calc(100vw - 32px)",
                  sm: "430px",
                },
                maxWidth: 450,
                p: {
                  xs: 1.3,
                  sm: 1.6,
                },
                borderRadius: 2.5,
                display: "flex",
                alignItems: "flex-start",
                gap: 1.4,
                backgroundColor: "#ffffff",
                border: "1px solid rgba(15,23,42,0.08)",
                boxShadow: "0 18px 45px rgba(15,23,42,0.18)",
                overflow: "hidden",
                pointerEvents: "auto",
                animation: `floatingNewsNotification ${duration}ms linear forwards`,
                animationPlayState: isHovered ? "paused" : "running",
                transition: "box-shadow 0.2s ease, border-color 0.2s ease",
                "&:hover": {
                  animationPlayState: "paused",
                  boxShadow: "0 22px 50px rgba(15,23,42,0.28)",
                  borderColor: "rgba(10, 75, 182, 0.35)",
                  cursor: "pointer",
                },
                zIndex: 99999 + index,
              }}
            >
              {/* Left Icon */}
              <Box
                sx={{
                  width: {
                    xs: 40,
                    sm: 44,
                  },
                  height: {
                    xs: 40,
                    sm: 44,
                  },
                  borderRadius: "50%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  mt: 0.3,
                  color: item.color || "#2563eb",
                  backgroundColor: item.bgColor || "rgba(37,99,235,0.10)",
                  "& svg": {
                    fontSize: {
                      xs: 21,
                      sm: 24,
                    },
                  },
                }}
              >
                {item.icon}
              </Box>

              {/* Content */}
              <Box
                sx={{
                  flex: 1,
                  minWidth: 0,
                }}
              >
                {/* Top Header: Type + Count Badge */}
                <Box
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 1,
                  }}
                >
                  <Typography
                    sx={{
                      fontSize: {
                        xs: 10,
                        sm: 11,
                      },
                      fontWeight: 800,
                      letterSpacing: 1,
                      color: item.color || "#2563eb",
                      lineHeight: 1.2,
                    }}
                  >
                    {item.type}
                  </Typography>

                  <Chip
                    label={`${currentCount}/${MAX_FOLLOWUP_MARKS}`}
                    size="small"
                    sx={{
                      height: 18,
                      fontSize: "10px",
                      fontWeight: 700,
                      backgroundColor: "#f1f5f9",
                      color: "#475569",
                    }}
                  />
                </Box>

                {/* Message */}
                <Typography
                  sx={{
                    mt: 0.4,
                    fontSize: {
                      xs: 13,
                      sm: 14.5,
                    },
                    lineHeight: 1.35,
                    fontWeight: 700,
                    color: "#172033",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: {
                      xs: "normal",
                      sm: "nowrap",
                    },
                  }}
                >
                  {item.message}
                </Typography>

                {/* Bottom Footer: Time + Baat Ho Gayi Button */}
                <Box
                  sx={{
                    mt: 0.85,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 1,
                  }}
                >
                  <Typography
                    sx={{
                      fontSize: {
                        xs: 10,
                        sm: 11,
                      },
                      color: "#6b7280",
                    }}
                  >
                    {item.appointmentTime || moment().format("hh:mm A")}
                  </Typography>

                  <Button
                    size="small"
                    variant="contained"
                    startIcon={
                      <CheckCircleOutlineRoundedIcon
                        sx={{ fontSize: "14px !important" }}
                      />
                    }
                    onClick={(e) => handleMarkDone(e, item)}
                    sx={{
                      textTransform: "none",
                      fontSize: "11px",
                      fontWeight: 700,
                      py: 0.25,
                      px: 1.1,
                      minHeight: "24px",
                      borderRadius: 1.5,
                      backgroundColor: "#16a34a",
                      boxShadow: "none",
                      "&:hover": {
                        backgroundColor: "#15803d",
                        boxShadow: "none",
                      },
                    }}
                  >
                    Follow-Up Done  ({currentCount + 1}/{MAX_FOLLOWUP_MARKS})
                  </Button>
                </Box>
              </Box>

              {/* Close Button */}
              <IconButton
                size="small"
                onClick={(e) => handleClose(e, item.id)}
                sx={{
                  flexShrink: 0,
                  color: "#737373",
                  mt: -0.5,
                  mr: -0.5,
                  "&:hover": {
                    backgroundColor: "rgba(0,0,0,0.05)",
                  },
                }}
              >
                <CloseRoundedIcon fontSize="small" />
              </IconButton>
            </Paper>
          );
        })}
      </Box>
    </>,
    document.body
  );
};

export default FloatingNewsNotifications;