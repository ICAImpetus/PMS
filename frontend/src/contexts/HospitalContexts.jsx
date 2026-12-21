import React, {
    createContext,
    useEffect,
    useMemo,
    useState
} from "react";

import { commonRoutes, whatsAppRoutes } from "../api/apiService";
import { UserContextHook } from "./UserContexts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-toastify";

export const HospitalContext = createContext();

const filterOptions = [
    { key: "Today", value: "today" },
    { key: "Yesterday", value: "yesterday" },
    { key: "Last 7 Days", value: "last7" },
    { key: "Last 30 Days", value: "last30" },
    { key: "Last 3 Month", value: "last3M" }
];

const defaultPagination = {
    page: 1,
    totalDocument: 0,
    totalPages: 0,
    limit: 10
};

export const GlobalHospitalContextProvider = ({ children }) => {
    const queryClient = useQueryClient();
    const today = new Date();

    const startOfToday = new Date(today);
    startOfToday.setHours(0, 0, 0, 0);

    const endOfToday = new Date(today);
    endOfToday.setHours(23, 59, 59, 999);

    const { currentUser } = UserContextHook();
    const role = currentUser?.type?.toLowerCase();

    const isSuperAdmin = role === "superadmin";
    const isSuperManager = role === "supermanager";
    const isExecutive = role === "executive";
    const isDoctor = role === "doctor"
    const isAdmin = ["superadmin", "admin"].includes(role);
    const isNonAdmin = ["teamleader", "supermanager", "executive", "doctor"].includes(role);
    const isNurse = role === "nursingstaff";



    // Please dont change the default value of selectedHostpital and selectedBranch, it will break the whole app.
    const [selectedHostpital, setSelectedHostpital] = useState(
        isNonAdmin
            ? currentUser?.hospitals?.[0]?.hospitalId?._id || null
            : null
    );

    const [selectedBranch, setSelectedBranch] = useState(isDoctor ? currentUser?.refId?.branch || null : null);
    const [branchCount, setBranchCount] = useState(0);
    const [doctorStats, setDoctorStats] = useState({
        todayAppointments: { value: 0, trend: 0 },
        pendingConsultations: { value: 0, trend: 0 },
        totalPatients: { value: 0, trend: 0 },
        emergencyAlerts: 0,
        averageRating: 0,
        consultationRate: 0,
    });

    const [pagination, setPagination] = useState({
        patients: { ...defaultPagination },
        users: { ...defaultPagination },
        forms: { ...defaultPagination },
        auditLogs: { ...defaultPagination }
    });

    const [filter, setFilter] = useState(
        filterOptions[0]?.value || ""
    );
    const [dateRangeFilter, setDateRangeFilter] = useState({
        startDate: "",
        endDate: ""
    });



    const mergePaginatedData = (oldData = [], newData = [], page = 1) => {
        if (page === 1) return newData;

        const oldIds = new Set(oldData.map((item) => item?._id));

        const filteredNew = newData.filter(
            (item) => !oldIds.has(item?._id)
        );

        return [...oldData, ...filteredNew];
    };

    const [appointments, setAppointments] = useState([]);
    const [recentConsultations, SetRecentConsultations] = useState([]);
    const [pastappointments, setPastAppointments] = useState([]);
    const [users, setUsers] = useState([]);
    const [allLogs, setAllLogs] = useState([]);
    const [tabValue, setTabValue] = useState(0);

    const [forms, setForms] = useState({
        today: [],
        appointments: [],
        followups: []
    });

    const [metrics, setMetrics] = useState({});

    const [dateFilter, setDateFilter] = useState("today");
    const [dateRange, setDateRange] = useState({
        startDate: startOfToday.toISOString(),
        endDate: endOfToday.toISOString(),
    });

    const getDateRange = (filter) => {
        const now = new Date();

        switch (filter) {
            case "today": {
                const startDate = new Date(now);
                startDate.setHours(0, 0, 0, 0);

                const endDate = new Date(now);
                endDate.setHours(23, 59, 59, 999);

                return { startDate, endDate };
            }

            case "yesterday": {
                const startDate = new Date(now);
                startDate.setDate(startDate.getDate() - 1);
                startDate.setHours(0, 0, 0, 0);

                const endDate = new Date(now);
                endDate.setDate(endDate.getDate() - 1);
                endDate.setHours(23, 59, 59, 999);

                return { startDate, endDate };
            }

            case "last7": {
                const startDate = new Date(now);
                startDate.setDate(startDate.getDate() - 6);
                startDate.setHours(0, 0, 0, 0);

                return {
                    startDate,
                    endDate: now,
                };
            }

            case "last30": {
                const startDate = new Date(now);
                startDate.setDate(startDate.getDate() - 29);
                startDate.setHours(0, 0, 0, 0);

                return {
                    startDate,
                    endDate: now,
                };
            }

            case "last3M": {
                const startDate = new Date(now);
                startDate.setMonth(startDate.getMonth() - 3);
                startDate.setHours(0, 0, 0, 0);

                return {
                    startDate,
                    endDate: now,
                };
            }

            default:
                return {
                    startDate: null,
                    endDate: null,
                };
        }
    };

    const handleFilterChange = (value) => {
        setFilter(value);

        const range = getDateRange(value);

        setDateRange({
            startDate: range.startDate?.toISOString(),
            endDate: range.endDate?.toISOString(),
        });

    };



    const updatePagination = (key, newPagination) => {

        if (!newPagination) return;

        setPagination((prev) => {
            const prevData = prev[key];

            if (
                prevData.page === newPagination.page &&
                prevData.totalPages === newPagination.totalPages &&
                prevData.totalDocument === newPagination.totalDocument
            ) {
                return prev;
            }

            return {
                ...prev,
                [key]: {
                    ...prevData,
                    ...newPagination
                }
            };
        });
    };



    useEffect(() => {
        if (currentUser?.hospitals?.length) {
            setSelectedHostpital(
                currentUser?.hospitals?.[0]?.hospitalId?._id ||
                currentUser?.hospitals?.[0]?.hospitalId
            );
        }
    }, [isNonAdmin, currentUser]);




    const { data: doctors = [], isLoading: isDoctorsLoading } = useQuery({
        queryKey: ["doctors", selectedHostpital],
        queryFn: async () => {
            const res = await commonRoutes.getDoctors(selectedHostpital);
            return res.data?.data || [];
        },
        enabled: Boolean(isNurse && selectedHostpital),
    });

    const { mutate: addCampData, isPending: isSavingCamp } = useMutation({
        mutationFn: async (payload) => {
            const res = await commonRoutes.addCampData(selectedHostpital, payload);
            return res.data;
        },
        onSuccess: () => {
            // Save hone ke baad campData table/list ko automatically refresh karega
            queryClient.invalidateQueries({ queryKey: ["campData", selectedHostpital] });
        },
        onError: (error) => {
            console.error("Failed to save camp data:", error);
        },
    });

    const { data: campData = [], isLoading: isCampLoading, refetch: fetchCampData } = useQuery({
        queryKey: ["campData", selectedHostpital],
        queryFn: async () => {
            const res = await commonRoutes.getCampData(selectedHostpital);
            return res.data;
        },
        enabled: Boolean(isExecutive && selectedHostpital),
    });


    const {
        data: hospitalsData,
        isFetching: hospitalsLoading,
        error: hospitalsError,
        refetch: refetchHospital
    } = useQuery({
        queryKey: ["hospitals"],
        queryFn: async () => {
            const res = await commonRoutes.getAllHospital();
            return res.data;
        },
        enabled: !isExecutive && !isDoctor && !isNurse,
        onError: () => toast.error("Failed to fetch hospitals")
    });

    useEffect(() => {
        if (hospitalsData?.data?.length && !selectedHostpital) {
            setSelectedHostpital(hospitalsData.data[0]?._id);
            setBranchCount(hospitalsData.data[0]?.branchCount);
        }
    }, [hospitalsData]);



    const {
        data: branchesData,
        isLoading: branchesLoading,
        error: branchesError
    } = useQuery({
        queryKey: ["branches", selectedHostpital, role],
        queryFn: async () => {

            const res = (isAdmin || isSuperManager)
                ? await commonRoutes.getHospitalBranchById(selectedHostpital)
                : await commonRoutes.branchesByRole(selectedHostpital);

            return res.data;
        },
        enabled: !!selectedHostpital && !isDoctor && !isNurse,
        onError: () => toast.error("Failed to fetch branches")
    });

    useEffect(() => {
        if (branchesData?.data?.length && !selectedBranch) {
            setSelectedBranch(branchesData.data[0]?._id);
        }
    }, [branchesData]);



    const {
        data: dashboardData,
        isFetching: dashboardLoading,
        refetch: refetchDashboard,
        error: dashboardError
    } = useQuery({
        queryKey: ["dashboard", selectedHostpital, selectedBranch, dateRange.startDate, dateRange.endDate],
        queryFn: async () => {
            const [dashboardRes, alertRes] = await Promise.all([
                commonRoutes.getDashboard(
                    selectedBranch,
                    selectedHostpital,
                    dateRange.startDate,
                    dateRange.endDate

                ),

                commonRoutes.getCreatedCodeAlerts(
                    selectedHostpital,
                    selectedBranch
                )
            ]);

            return {
                analytics:
                    dashboardRes?.data?.data?.analytics || {},

                branchFollowups:
                    dashboardRes?.data?.data?.branchFollowups || {},

                codeAlerts:
                    alertRes?.data?.data || []
            };
        },
        enabled: !!selectedHostpital && !!selectedBranch && !isDoctor,
        onError: () => toast.error("Dashboard load failed")
    });





    const {
        data: codeAlertsData,
        error: codeAlertsDataError,
        isFetching: codeAlertsDataRefetchLoader,
        refetch: refetchCodeAlertsData
    } = useQuery({
        queryKey: [
            "codeAlertsData",
            selectedHostpital,
            selectedBranch
        ],
        queryFn: async () => {

            const res = await commonRoutes.getCodeAlerts(
                selectedHostpital,
                selectedBranch
            );

            return res?.data?.data || [];
        },
        enabled:
            !!selectedHostpital &&
            !!selectedBranch &&
            isExecutive,

        onError: () =>
            toast.error("Failed to fetch Hospital Code")
    });


    const {
        data: leadsData,
        error: leadsDataError,
        isFetching: leadsDataRefetchLoader,
        refetch: refetchleadsData
    } = useQuery({
        queryKey: [
            "leadsData",
            selectedHostpital,
            selectedBranch
        ],
        queryFn: async () => {

            const res = await commonRoutes.getLeads(
                selectedHostpital,
                selectedBranch
            );

            return res?.data?.data || [];
        },
        enabled:
            !!selectedHostpital &&
            !!selectedBranch &&
            (isExecutive || isAdmin),

        onError: () =>
            toast.error("Failed to fetch Hospital Code")
    });

    const leadMutation = useMutation({
        mutationFn: async ({ leadId, leadStatus, rejectReason }) => {
            console.log("Updating lead:", { leadId, leadStatus, rejectReason });

            return await commonRoutes.updateLeadStatus(
                selectedHostpital,
                leadId,
                leadStatus,
                rejectReason
            );
        },
        onSuccess: (data) => {
            toast.success("Lead status updated successfully!");
            queryClient.invalidateQueries({ queryKey: ["leadsData"] });
        },
        onError: (error) => {
            console.error("Error updating lead status:", error);
        }
    });
    const {
        data: formEditChanges,
        error: formEditChangesError,
        isFetching: formEditChangesRefetchLoader,
        refetch: refetchformEditChanges
    } = useQuery({
        queryKey: [
            "formEditChanges",
            selectedHostpital,
            selectedBranch
        ],
        queryFn: async () => {

            const res = await commonRoutes.getFormEditChanges(
                selectedHostpital
            );

            return res?.data?.data || [];
        },
        enabled:
            !!selectedHostpital &&
            isAdmin,

        onError: () =>
            toast.error("Failed to fetch Hospital Code")
    });

    const updateFormStatusMutation = useMutation({
        mutationFn: async ({ formId, status, branchId }) => {
            return await commonRoutes.updateFormEditStatus({
                formId,
                hosId: selectedHostpital,
                branchId,
                status,
            });
        },
        onSuccess: (res, variables) => {
            const actionText = variables.status === "APPROVED" ? "Approved" : "Rejected";
            toast.success(`Form change request ${actionText} successfully!`);
            queryClient.invalidateQueries(["formEditChanges"]);
        },
        onError: (err) => {
            toast.error(err?.response?.data?.message || "Failed to update form status");
        },
    });

    const {
        data: usersData,
        isFetching: usersLoading,
        refetch: refetchUsers,
        error: usersError
    } = useQuery({
        queryKey: [
            "users",
            selectedHostpital,
            pagination.users.page
        ],
        queryFn: async () => {

            const res = await commonRoutes.getAllUsers(
                selectedHostpital,
                pagination.users
            );

            return res.data;
        },
        enabled: !!selectedHostpital && !isExecutive && !isDoctor && !isNurse,
        keepPreviousData: true,
        onError: () => toast.error("Users fetch failed")
    });

    useEffect(() => {

        // //console.log("userDtata", usersData);

        if (!usersData) return;

        setUsers(usersData?.data || []);
        // //console.log("user", users);


        updatePagination(
            "users",
            usersData?.pagination
        );

    }, [usersData]);





    const {
        data: adminsData,
        isFetching: adminsLoading,
        refetch: refetchAdmins,
        error: adminsError
    } = useQuery({
        queryKey: ["admins"],
        queryFn: async () => {

            const res = await commonRoutes.getAllUsers(
                null,
                null,
                "admin"
            );

            return res.data;
        },
        enabled: isSuperAdmin,
        onError: () => toast.error("Admins fetch failed")
    });

    // doctor api
    const enabledQuery =
        !!selectedHostpital &&
        isDoctor;


    //console.log("currentUser", currentUser);
    //console.log("enabledQuery", enabledQuery);
    //console.log("!!selectedHostpital ", !!selectedHostpital);
    //console.log(" !!currentUser?._id ", !!currentUser?.mongoId);
    //console.log("isDoctor", isDoctor);

    const {
        data: appointmentData,
        isFetching: appointmentLoading,
        refetch: refetchAppointments,
        error: appointmentError,
    } = useQuery({
        queryKey: [
            "doctorAppointments",
            selectedHostpital,
            selectedBranch,
            dateFilter
        ],

        queryFn: async () => {
            const res = await commonRoutes.getDoctorAppointments(
                selectedHostpital,
                selectedBranch,
                dateFilter
            );

            return res.data;
        },

        enabled: enabledQuery
    });

    const {
        data: pastAppointmentData,
        isFetching: pastAppointmentLoading,
        refetch: refetchPastAppointments,
        error: pastAppointmentError,
    } = useQuery({
        queryKey: [
            "doctorPastAppointments",
            selectedHostpital,
            selectedBranch,
            tabValue,
        ],

        queryFn: async () => {
            const res = await commonRoutes.getPastDoctorAppointments(
                selectedHostpital,
                selectedBranch,
                1,
                10
            );

            return res.data?.data;
        },

        enabled:
            enabledQuery &&
            tabValue === 1,
    });



    //console.log("stataenabledQuery", enabledQuery);


    // 1. Doctor Stats Fetching with React Query
    const {
        data: doctorStatsData,
        isFetching: isStatsLoading,
        refetch: refetchDoctorStats,
        error: doctorStatsError,
    } = useQuery({
        queryKey: [
            "doctorDashboardStats",
            selectedHostpital,
            selectedBranch,
        ],
        queryFn: async () => {
            const res = await commonRoutes.getDoctorDashboard(
                selectedHostpital,
                selectedBranch,
            );
            return res.data?.data;
        },
        enabled: enabledQuery,
    });

    // 2. Set Stats State when Data Arrives
    useEffect(() => {
        if (!doctorStatsData) return;

        setDoctorStats((prevStats) => ({
            ...prevStats,
            todayAppointments: {
                value: doctorStatsData.todayAppointments?.value ?? prevStats.todayAppointments.value,
                trend: doctorStatsData.todayAppointments?.trend ?? prevStats.todayAppointments.trend,
            },
            pendingConsultations: {
                value: doctorStatsData.pendingConsultations?.value ?? prevStats.pendingConsultations.value,
                trend: doctorStatsData.pendingConsultations?.trend ?? prevStats.pendingConsultations.trend,
            },
            totalPatients: {
                value: doctorStatsData.totalPatients?.value ?? prevStats.totalPatients.value,
                trend: doctorStatsData.totalPatients?.trend ?? prevStats.totalPatients.trend,
            },
            emergencyAlerts: doctorStatsData.emergencyAlerts ?? prevStats.emergencyAlerts,
            averageRating: doctorStatsData.averageRating ?? prevStats.averageRating,
            consultationRate: doctorStatsData.consultationRate ?? prevStats.consultationRate,
        }));
    }, [doctorStatsData]);
    useEffect(() => {
        if (!pastAppointmentData) return;

        setPastAppointments(pastAppointmentData);
    }, [pastAppointmentData, tabValue]);
    useEffect(() => {


        if (!appointmentData) return;

        // setAppointments((prev) =>
        //     mergePaginatedData(
        //         prev,
        //         patientsData?.data || [],
        //         pagination.patients.page
        //     )
        // );

        // updatePagination(
        //     "patients",
        //     patientsData?.pagination
        // );

        setAppointments(appointmentData?.data || [])
        SetRecentConsultations(appointmentData?.recentConsultations || [])

    }, [appointmentData]);

    const {
        data: auditLogsData,
        isLoading: auditLogsLoading,
        error: auditLogsError
    } = useQuery({
        queryKey: [
            "auditLogs",
            pagination.auditLogs.page
        ],

        queryFn: async () => {

            const res =
                await commonRoutes.getAuditLogs(
                    pagination.auditLogs
                );

            return res.data;
        },

        enabled: isAdmin,

        keepPreviousData: true,

        onError: () =>
            toast.error("Audit logs failed")
    });

    const whatsAppConnectMutation = useMutation({
        mutationFn: async ({ code, wabaId, phoneNumberId }) => {
            return await whatsAppRoutes.connectWhatsApp(
                code,
                selectedHostpital,
                wabaId,
                phoneNumberId
            );
        },
        onSuccess: (res) => {
            toast.success("WhatsApp connected successfully!");
            // queryClient.invalidateQueries(["dashboard", selectedHostpital, selectedBranch]);
        },
        onError: (err) => {
            toast.error(err?.response?.data?.message || "Failed to connect WhatsApp");
        },
    });

    useEffect(() => {

        if (!auditLogsData) return;

        setAllLogs((prev) =>
            mergePaginatedData(
                prev,
                auditLogsData?.data || [],
                pagination.auditLogs.page
            )
        );

        updatePagination(
            "auditLogs",
            auditLogsData?.pagination
        );

    }, [auditLogsData]);

    useEffect(() => {

        setForms({
            today: [],
            appointments: [],
            followups: []
        });

        setPagination((prev) => ({
            ...prev,
            forms: {
                ...prev.forms,
                page: 1
            }
        }));

    }, [selectedHostpital, selectedBranch, filter]);

    // useEffect(() => {

    //     setUsers([]);

    //     setPagination((prev) => ({
    //         ...prev,
    //         users: {
    //             ...prev.users,
    //             page: 1
    //         }
    //     }));

    // }, [selectedHostpital]);

    useEffect(() => {

        setAllLogs([]);

        setPagination((prev) => ({
            ...prev,
            auditLogs: {
                ...prev.auditLogs,
                page: 1
            }
        }));

    }, []);


    const hospitals = hospitalsData?.data || [];
    const branches = branchesData?.data || [];
    const admins = adminsData?.data || [];

    const analytics =
        dashboardData?.analytics || {};

    const branchFollowups =
        dashboardData?.branchFollowups || {};

    const codeAlerts =
        dashboardData?.codeAlerts || [];



    const loading = {
        hospitals: hospitalsLoading,
        branches: branchesLoading,
        dashboard: dashboardLoading,
        users: usersLoading,
        admins: adminsLoading,
        auditLogs: auditLogsLoading,
        appointmentLoading,
        pastAppointmentLoading,
        isStatsLoading,



        // isAnyLoading:
        //     hospitalsLoading ||
        //     branchesLoading ||
        //     dashboardLoading
    };



    const errors = {
        hospitals: hospitalsError,
        branches: branchesError,
        dashboard: dashboardError,
        users: usersError,
        admins: adminsError,
        auditLogs: auditLogsError,
        appointmentError,
        pastAppointmentError
    };





    const contextValue = useMemo(() => ({
        hospitals,
        branches,
        userData: users,
        admins,
        allLogs,
        branchCount,
        doctors,
        isDoctorsLoading,
        addCampData,
        isSavingCamp,
        fetchCampData,

        campData,
        isCampLoading,



        analytics,
        metrics,
        forms,
        codeAlerts,
        branchFollowups,
        codeAlertsData,
        formEditChanges,

        dateFilter,

        appointments,
        recentConsultations,
        pastappointments,

        selectedHostpital,
        selectedBranch,

        pagination,
        filter,
        dateRange,

        filterOptions,
        tabValue,
        doctorStats,
        leadsData,
        leadMutation,

        setTabValue,
        setDateFilter,
        setSelectedHostpital,
        setAppointments,
        setSelectedBranch,
        setPagination,
        setFilter,
        setForms,
        setDateRangeFilter,
        setDateRange,
        setDoctorStats,

        isSuperAdmin,
        isAdmin,
        isNonAdmin,
        role,

        loading,
        errors,

        leadsDataRefetchLoader,
        whatsAppConnectMutation,
        updateFormStatusMutation,
        refetchDashboard,
        refetchHospital,
        refetchAdmins,
        refetchUsers,
        refetchAppointments,
        refetchleadsData,
        dateRangeFilter,
        handleFilterChange

    }), [
        tabValue,
        hospitals,
        branches,
        users,
        admins,
        allLogs,
        branchCount,
        analytics,
        metrics,
        forms,
        codeAlerts,
        leadsData,
        leadMutation,
        branchFollowups,
        codeAlertsData,
        formEditChanges,
        selectedHostpital,
        selectedBranch,
        pagination,
        appointmentData,
        pastAppointmentData,
        filter,
        dateRangeFilter,
        isSuperAdmin,
        isAdmin,
        isNonAdmin,
        doctors,
        isDoctorsLoading,
        addCampData,
        isSavingCamp,
        fetchCampData,
        campData,
        isCampLoading,

        role,
        loading,
        errors,
        dateRange,
        leadsDataRefetchLoader,
        refetchleadsData,
        handleFilterChange
    ]);
    return (
        <HospitalContext.Provider value={contextValue}>
            {children}
        </HospitalContext.Provider>
    );
};

export default HospitalContext;