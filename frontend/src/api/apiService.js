// import { updateLabTest } from "../../../backend/controllers/hospitalController";
// import { updateLabTest } from "../../../backend/controllers/hospitalController";
import API from "./axiosInstance";

export const commonRoutes = {

  login: (data) => API.post("api/login", data),
  getMe: () => API.get("/api/getMe"),


  getDoctors: (selectedHostpital) => API.get("/api/v2/get-doctors", {
    params: {
      hosId: selectedHostpital
    }
  }),

  checkUserReleaseStatus: async (hosId, branchId) => API.get("/api/check/releaseStatus", {
    params: {
      hosId,
      branchId
    },
  }),

  acknowledgeRelease: (hosId, branchId, releaseId) => API.post("/api/update/release", { releaseId }, {
    params: {
      hosId,
      branchId
    }
  }),
  getCampData: (selectedHostpital) => API.get("/api/v2/get-camp-feed", {
    params: {
      hosId: selectedHostpital
    }
  }),

  addCampData: (selectedHostpital, payload) => API.post("/api/v2/camp-feed", payload, {
    params: {
      hosId: selectedHostpital
    }
  }),

  updateUserPassword: (username, newPassword) => {
    return API.put("/api/updatePassword", { username, newPassword })
  },
  getAllUsers: (hosId = null, branchId = null, filterType = null) => {
    const params = {};

    if (hosId) params.hosId = hosId;
    if (branchId) params.branchId = branchId;
    if (filterType) params.filterType = filterType;

    return API.get(`/api/getAllUsers`, { params });
  },
  getAllHospital: () => API.get(`api/getAllHospitals`),

  addBranch: (hosId, data) => API.post(`api/add-branch/${hosId}`, data),
  updateBranch: (hosId, branchId, data) => API.post(`api/update-branch`, data, {
    params: {
      hosId,
      branchId

    }
  }),
  deleteBranch: (hosId, branchId) => API.delete(`api/hospitals/${hosId}/branch/${branchId}`),


  checkUserName: (username) =>
    API.get(`api/check-user-name?username=${username}`),

  getHospitalBranchById: (id) => API.get(`api/all-hospital-branches/${id}`),
  getBranchById: (id, hosId) => API.get(`api/single-branch/${hosId}/${id}`),
  getBranchByIdForForms: (id, hosId) => API.get(`api/branch-forms/${hosId}/${id}`),
  branchesByRole: (hosId) => API.get(`api/getBranchesByRole`, {
    params: {
      hosId
    }
  }),

  getSingleDoctor: (hosId, docId) => API.get(`api/doctor-profile/${docId}`, {
    params: {
      hosId
    }
  }),

  uploadBranchCSV: (hosId, branchId, formdata) => {
    return API.post(`api/upload-branch-csv`, formdata, {
      params: {
        hosId,
        branchId
      }
    })
  },
  uploadFormsCSV: (hosId, branchId, formdata) => {
    return API.post(`api/bulk-upload`, formdata, {
      params: {
        hosId,
        branchId
      }
    })
  },
  addDoctor: (hosId, branchId, data) => {
    return API.post(`api/add-doctor`, data, {
      params: {
        hosId, branchId
      }
    })
  },


  removeDoc: (hosId, docId) =>
    API.delete(`api/remove-doctor/${docId}`, {
      params: {
        hosId
      }
    }),

  updateDoctor: (hosId, docId, data) =>
    API.put(`api/update-doctor/${docId}`, data, {
      params: {
        hosId
      }
    }),

  updateDoctorStatus: (hosId, docId, currentStatus, unavailableDates = []) =>
    API.put(`api/update-doctor-status/${docId}`, { unavailableDates }, {
      params: {
        hosId,
        currentStatus
      }
    }),

  addUsers: (data) =>
    API.post(`api/addUsers`, data),

  updateUser: (id, data) => {
    return API.put(`api/updateUser/${id}`, data)
  },

  addDep: (hosId, branchId, data) =>
    API.post(`api/add-dep`, data, {
      params: {
        hosId, branchId
      }
    }),

  removeDep: (hosId, depId) =>
    API.delete(`api/remove-dep/${depId}`, {
      params: {
        hosId
      }
    }),

  updateDep: (hosId, depId, data) =>
    API.put(`api/update-dep/${depId}`, data, {
      params: {
        hosId
      }
    }),

  addEmpanelment: (hosId, branchId, data) =>
    API.post(`api/add-empanelment`, data, {
      params: {
        hosId,
        branchId
      }
    }),

  updateEmpanelment: (hosId, empId, data) =>
    API.put(`api/update-empanelment/${empId}`, data, {
      params: {
        hosId
      }
    }),

  removeEmp: (hosId, empId) =>
    API.delete(`api/remove-empanelment/${empId}`, {
      params: {
        hosId
      }
    }),



  addLabtest: (hosId, branchId, data) =>
    API.post(`api/add-labtest`, data, {
      params: {
        hosId, branchId
      }
    }),

  updateLabTest: (hosId, labTestId, data) =>
    API.put(`api/update-labtest/${labTestId}`, data, {
      params: {
        hosId
      }
    }),

  removeLabtest: (hosId, labTestId) =>
    API.delete(`api/remove-labtest/${labTestId}`, {
      params: {
        hosId
      }
    }),



  addIPDandDayCare: (hosId, branchId, type, data) =>
    API.post(`api/add-ipd-day-care`, data, {
      params: {
        hosId,
        branchId,
        type
      }
    }),

  updateIPDAndDayCare: (hosId, id, type, data) =>
    API.put(`api/update-ipd-day-care/${id}`, data, {
      params: {
        hosId,
        type
      }
    }),

  removeIPDandDayCare: (hosId, id, type) =>
    API.delete(`api/remove-iPDandDayCare/${id}`, {
      params: {
        hosId,
        type
      }
    }),



  addProcedure: (hosId, branchId, data) =>
    API.post(`api/add-procedure`, data, {
      params: {
        hosId,
        branchId,
      }
    }),

  updateProcedure: (hosId, procedureId, type, data) =>
    API.put(`api/update-procedure/${procedureId}`, data, {
      params: {
        hosId,
        type,
      }
    }),

  removeProcedure: (hosId, procedureId) =>
    API.delete(`api/remove-procedure/${procedureId}`, {
      params: {
        hosId,
      }
    }),



  addIncharge: (hosId, branchId, data) =>
    API.post(`api/add-incharge`, data, {
      params: {
        hosId,
        branchId
      }
    }),

  updateIncharge: (hosId, inchargeId, data) =>
    API.put(`api/update-incharge/${inchargeId}`, data, {
      params: {
        hosId,
      }
    }),

  removeIncharge: (hosId, inchargeId) =>
    API.delete(`api/remove-incharge/${inchargeId}`, {
      params: {
        hosId,
      }
    }),



  addCodeAnnouncement: (hosId, branchId, data) =>
    API.post(`api/add-code-announcement`, data, {
      params: {
        hosId,
        branchId
      }
    }),

  updateCodeAnnouncement: (hosId, codeAnnouncementId, data) =>
    API.put(`api/update-code-announcement/${codeAnnouncementId}`, data, {
      params: {
        hosId,
      }
    }),

  removeCodeAnnouncement: (hosId, codeAnnouncementId) =>
    API.delete(`api/remove-code-announcement/${codeAnnouncementId}`, {
      params: {
        hosId,
      }
    }),



  createCodeAlert: (hosId, branchId, data) =>
    API.post(`api/add-code-alert`, data, {
      params: {
        hosId,
        branchId
      }
    }
    ),


  getFilledForms: (
    page,
    hospitalId,
    branchId,
    startDate,
    endDate,
    searchName,
    purpose,
    formsModalOpen,
    formsTypeFilter,
    isExport = false
  ) => {
    const params = { page, isExport };

    if (hospitalId) params.hospitalId = hospitalId;
    if (branchId) params.branchId = branchId;
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    if (searchName?.trim()) params.searchName = searchName.trim();
    if (purpose && purpose !== "All") params.purpose = purpose;
    if (formsModalOpen) params.formsModalOpen = formsModalOpen;
    if (formsTypeFilter) params.formsTypeFilter = formsTypeFilter;

    return API.get("/api/filled-forms", { params });
  },

  markFollowupNotification: (hosId, branchId, formId) =>

    API.post(`api/mark-followup`, {}, {
      params: {
        hosId,
        branchId,
        formId
      }
    }),

  saveFilledForm: (hosId, branchId, data) =>

    API.post(`api/filled-forms`, data, {
      params: {
        hosId,
        branchId
      }
    }),

  updateFilledForm: (hosId, branchId, formId, data) =>

    API.put(`api/forms/${formId}`, data, {
      params: {
        hosId,
        branchId
      }
    }),


  getFormById: (hosId, branchId, formId) =>

    API.get(`api/forms/${formId}`, {
      params: {
        hosId,
        branchId
      }
    }),



  addHospitalIpAddresses: (hospitalId, ipPayload) =>
    API.post(`api/ip-addresses`, { ipAddresses: ipPayload }, {
      params: {
        hospitalId
      }
    }),

  removeHospitalIpAddress: (hospitalId, ipId) =>
    API.delete(`api/ip-addresses/${ipId}`, {
      params: {
        hospitalId
      }
    }),

  getSuggestions: (hospitalId) =>
    API.get(`api/getSuggestions/${hospitalId}`),

  getCodeAlerts: (hospitalId, branchId) => {

    return API.get(`api/getCodeAlert`, {
      params: {
        hospitalId, branchId
      }
    })

  },
  getLeads: (hospitalId, branchId) => {

    return API.get(`api/leads`, {
      params: {
        hospitalId, branchId
      }
    })

  },
  updateLeadStatus: (hospitalId, leadId, leadStatus = "", rejectReason = "") => {
    console.log("leadStatus", leadStatus);

    return API.put(`api/update-lead-status`, {
      leadStatus,
      rejectReason
    }, {
      params: {
        hospitalId,
        leadId

      }
    })

  },
  getFormEditChanges: (hospitalId) => {
    return API.get(`api/edit-changes`, {
      params: {
        hospitalId
      }
    })

  },
  updateFormEditStatus: ({ formId, hosId, branchId, status }) => {
    return API.put(`api/edit-status`, {
      formId,
      hosId,
      branchId,
      status
    });
  },

  toggleCodeAlertStatus: (hosId, id) => {

    return API.put(`api/toggle-alert/${id}`, null, {
      params: {
        hosId
      }
    })
  }

  ,
  getCreatedCodeAlerts: (hospitalId, branchId) => {
    return API.get(`api/get-created-code-alert`, {
      params: {
        hospitalId,
        branchId
      }
    })
  },

  getPatients: (
    page,
    hospitalId = null,
    branchId = null,
    startDate = null,
    endDate = null,
    searchInput = null,
    isExport = false
  ) => {
    const params = { page, isExport };
    if (branchId != null) params.branchId = branchId;
    if (hospitalId) params.hospitalId = hospitalId;
    if (searchInput) params.searchInput = searchInput;
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    return API.get("api/get-patients", { params });
  },

  getSinglePatientsHistory: (
    hospitalId,
    patientId,
    page,
    startDate,
    endDate,
    searchInput,
    isExport = false
  ) => {

    const params = {
      hospitalId,
      patientId,
      page,
      isExport,
    };

    //console.log("params", params);


    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    if (searchInput) params.searchInput = searchInput;

    //console.log("paramr", params);


    return API.get(`api/single-patient-history/`, { params });
  },

  updateBookedSlots: (hosId, branchId, formId, slotId) =>

    API.put(`api/booked-slots/${slotId}/unbook`, null, {
      params: {
        hosId,
        branchId,
        formId
      }
    }),


  getBookedSlotsApi: (hosId, branchId, data) =>

    API.post(`api/booked-slots`, data, {
      params: {
        hosId,
        branchId
      }
    }),

  updateFormApi: (hosId, branchId, data) =>
    API.put(`api/update-form`, data, {
      params: {
        hosId,
        branchId
      }
    }),

  getPatientByMobile: (hospitalId, branchId, patientMobile, selctedPatientId) =>
    API.get(`api/getpatientByMobile`, {
      params: {
        hospitalId,
        branchId,
        patientMobile,
        selctedPatientId

      }
    }),

  getPatientCallHistoryByMobile: (hospitalId, branchId, patientMobile) =>
    API.get(`api/getpatientCallHistoryByMobile`, {
      params: {
        hospitalId,
        branchId,
        patientMobile
      }
    }),

  getRegisteredPatientsByNumber: (hospitalId, branchId, patientMobile) =>
    API.get(`api/registered-patients-by-number`, {
      params: {
        hospitalId,
        branchId,
        patientMobile
      }
    }),
  getDoctorAppointments: (
    hospitalId,
    branchId,
    dateFilter
  ) => {
    return API.get("api/doctor-appointments", {
      params: {
        hospitalId,
        branchId,
        dateFilter
      },
    })
  },
  getPastDoctorAppointments: (
    hospitalId,
    branchId,

    page = 1,
    limit = 10
  ) =>
    API.get("api/doctor-past-appointments", {
      params: {
        hospitalId,
        branchId,
        page,
        limit,
      },
    }),

  getDoctorDashboard: async (hospitalId, branchId) => {
    try {
      const response = await API.get("api/doctor-dashboard-stats", {
        params: {
          hospitalId,
          branchId
        },
      });

      //console.log("respon", response);

      return response;
    } catch (error) {
      console.error("Error fetching doctor dashboard stats:", error);
      throw error;
    }
  }

  ,
  getAuditLogs: () => API.get(`api/get-audit-logs`),

  getSelectedBranches: (hospitalId) => {
    return API.get(`api/get-branches`, {
      params: {
        hospitalId
      },
    });
  },
  getDashboard: (branch = null, hospitalId = null, startDate, endDate) => {
    const params = {};

    if (branch != null) params.branch = branch;
    if (hospitalId != null && hospitalId !== '' && hospitalId !== "") params.hospitalId = hospitalId;
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    return API.get("api/dashboard", { params });
  }
  ,
  assignData: (migraterId, migratedId) => API.put(`api/assign-data?from=${migraterId}&to=${migratedId}`),
  getNotifications: () => API.get("api/get-notifications"),
  markNotificationsRead: () => API.put("api/mark-notifications-read"),
  clearNotifications: () => API.delete("api/clear-notifications")

}

export const superAdminRoutes = {
  getAllHospital: () => API.get(`api/getAllHospitals`),
  addHospital: (data) => API.post(`api/addOrUpdateHospital`, data),
  updateHospital: (id, data) => API.put(`api/updateHospital/${id}`, data),
  getMasterSuggestions: (type) => API.get(`api/get-master-suggestions`, { params: { type } }),
  deleteUser: (id) => API.delete(`api/deleteUser/${id}`),
  getAllUsers: (hosId = null, branchId = null, filterType = null) => {
    const params = {};

    if (hosId) params.hosId = hosId;
    if (branchId) params.branchId = branchId;
    if (filterType) params.filterType = filterType;

    return API.get(`/api/getAllUsers`, { params });
  }
};


export const whatsAppRoutes = {
  connectWhatsApp: (code, hospitalId, wabaId, phoneNumberId) => {
    return API.post("/api/whatsapp-connect", { code, hospitalId, wabaId, phoneNumberId });
  },
  // registerWhatsAppAccount: (hospitalId, wabaId, phoneNumberId, accessToken) => {
  //   return API.post("/api/register", { hospitalId, wabaId, phoneNumberId, accessToken });
  // }
};