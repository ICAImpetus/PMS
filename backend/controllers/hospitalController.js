import mongoose from "mongoose";
import fs from "fs";
import csv from "csv-parser";
import { sanitizeHospitalPayload } from "../models/master.models/HospitalModel.js";
import {
  getAdminAgentModel, getAuditLogModel, getBranchModel, getCodeAlertModel, getCodeAnnoucementModel, getConnection, getDepartmentModel,
  getDoctorModel, getEmpanelmentModel,
  getFilledFormsModel, getHospitalModel,
  getInchargeModel, getIPDAndDayCareModel,
  getLabTestModel, getLeadModel, getPatientModel, getProcedureModel,
  getSuggestionsModel, MasterConn
} from "../utils/db.manager.js";
import { auditLog } from "../middlewares/apiLogger.middleware.js";
import { updateSuggestions } from "../utils/updateSuggestions.js";
import { toObjectId } from "../utils/toObjectId.js";
import cloudinary from "../utils/cloudinary.js";
import { NotificationSchema } from "../models/master.models/NotiificationModel.js";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";
import bcrypt from "bcrypt"
import { connecttoAca } from "../utils/database.js";
import { FormStatus } from "../models/teanants/FilledForm.js";
dayjs.extend(customParseFormat);

const HospitalModel = getHospitalModel(MasterConn)
const AdminAndAgentModel = getAdminAgentModel(MasterConn)
const AuditLog = getAuditLogModel(MasterConn)
const pop = (path, model, select = null) => ({
  path,
  model,
  ...(select && { select })
});


const normalizeTime = (value) => {
  if (value == null) return "";

  return String(value)
    .replace(/\u00A0/g, " ")      // Non-breaking space
    .replace(/[\r\n\t]/g, "")     // Remove new lines/tabs
    .replace(/\s+/g, " ")         // Multiple spaces -> single
    .trim()
    .toUpperCase()
    .replace(/(\d)(AM|PM)$/i, "$1 $2"); // 9:00AM -> 9:00 AM
};

const parseTime = (value) => {
  const time = normalizeTime(value);

  // Try multiple common formats
  const formats = [
    "h:mm A",
    "hh:mm A",
    "H:mm",
    "HH:mm",
  ];

  for (const format of formats) {
    const parsed = dayjs(time, format, true);
    if (parsed.isValid()) {
      return parsed;
    }
  }

  console.error("Invalid time format:", {
    original: value,
    normalized: time,
  });

  return null;
};
function getSession(time) {
  const hour = time.hour();

  if (hour < 12) return "Morning";
  if (hour < 17) return "Afternoon";
  return "Evening";
}
function generateSlots(start, end, slotMinutes, sessionName = "General") {
  if (!start || !end || !slotMinutes) {
    return [];
  }

  // //console.log("sessionName", sessionName);

  const startTime = parseTime(start);
  const endTime = parseTime(end);

  if (!startTime || !endTime) {
    return [];
  }

  if (!endTime.isAfter(startTime)) {
    return [];
  }

  const slots = [];

  let current = startTime.clone();

  while (current.isBefore(endTime)) {
    const next = current.add(Number(slotMinutes), "minute");

    if (next.isAfter(endTime)) break;

    slots.push({
      start: current.format("hh:mm A"),
      end: next.format("hh:mm A"),
      session: sessionName,
      isBooked: false,
    });

    current = next;
  }

  return slots;
}
export async function generateDoctorSlots(doctor) {
  if (!doctor?.timings) {
    //console.log("Doctor timings not found.");
    return [];
  }

  // Average patient time
  const rawTime = doctor.averagePatientTime;

  let slotMinutes = 10;

  if (typeof rawTime === "string") {
    slotMinutes = Number(rawTime.replace(/m|min|mins|minutes/gi, "").trim()) || 10;
  } else {
    slotMinutes = Number(rawTime) || 10;
  }

  if (slotMinutes <= 0) {
    slotMinutes = 10;
  }

  const clean = (value) =>
    value == null
      ? ""
      : String(value)
        .replace(/\u00A0/g, " ")
        .replace(/[\r\n\t]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .toUpperCase();

  const timings = {
    morning: {
      start: clean(doctor.timings?.morning?.start),
      end: clean(doctor.timings?.morning?.end),
    },
    evening: {
      start: clean(doctor.timings?.evening?.start),
      end: clean(doctor.timings?.evening?.end),
    },
    custom: {
      start: clean(doctor.timings?.custom?.start),
      end: clean(doctor.timings?.custom?.end),
    },
  };

  // //console.log("Doctor:", doctor.name);
  // //console.log("Timings:", timings);

  let allSlots = [];

  // Morning
  if (timings.morning.start && timings.morning.end) {
    const morningSlots = generateSlots(
      timings.morning.start,
      timings.morning.end,
      slotMinutes,
      "Morning"
    );

    // //console.log("Morning Slots:", morningSlots.length);

    allSlots.push(...morningSlots);
  }

  // Evening
  if (timings.evening.start && timings.evening.end) {
    const eveningSlots = generateSlots(
      timings.evening.start,
      timings.evening.end,
      slotMinutes,
      "Evening"
    );

    // //console.log("Evening Slots:", eveningSlots.length);

    allSlots.push(...eveningSlots);
  }

  // Custom
  if (timings.custom.start && timings.custom.end) {
    const customSlots = generateSlots(
      timings.custom.start,
      timings.custom.end,
      slotMinutes,
      "Custom"
    );

    // //console.log("Custom Slots:", customSlots.length);

    allSlots.push(...customSlots);
  }

  // //console.log("Total Slots:", allSlots.length);

  return allSlots;
}
const parseJSON = (value, fallback) => {
  try {
    if (!value) return fallback;
    if (typeof value === "object") return value;
    if (typeof value === "string" && (value.startsWith("{") || value.startsWith("["))) {
      return JSON.parse(value);
    }
    return value;
  } catch {
    return fallback;
  }
};

export const getLogs = async (req, res) => {
  try {
    const { page } = req.query

    const PAGE_LIMIT = 10;
    const pageNum = Math.max(parseInt(page) || 1, 1);
    const skip = (pageNum - 1) * PAGE_LIMIT;

    const [data, totalDocument] = await Promise.all([
      AuditLog.find({ level: "audit" }).skip(skip)
        .limit(PAGE_LIMIT).sort({ createdAt: -1 }),
      AuditLog.countDocuments()
    ])

    res.json({
      success: true,
      message: "Audit logs successfully fetched",
      data: data,
      pagination: {
        totalDocument,
        page: pageNum,
        totalPages: Math.ceil(totalDocument / PAGE_LIMIT),
      },
    });
  } catch (error) {
    console.error("Audit log fetch error:", error);
    res.status(500).json({
      success: false,
      message: "An error occurred while fetching audit logs",
    });
  }
};

export const AddHospital = async (req, res) => {
  let createdHospital = null;
  let uploadedPublicId = null;
  let uploadedImageUrl = null;

  //console.log("Received hospital data:", req.body);

  try {
    let hospitalData = sanitizeHospitalPayload(req.body || {});

    // =========================
    //  PARSE JSON FIELDS (IMPORTANT)
    // =========================
    if (typeof hospitalData.branches === "string") {
      hospitalData.branches = JSON.parse(hospitalData.branches);
    }

    if (typeof hospitalData.accondDetails === "string") {
      hospitalData.accondDetails = JSON.parse(hospitalData.accondDetails);
    }

    if (typeof hospitalData.managementDetails === "string") {
      hospitalData.managementDetails = JSON.parse(hospitalData.managementDetails);
    }

    // =========================
    //  VALIDATION
    // =========================
    if (!hospitalData?.name) {
      return res.status(400).json({
        success: false,
        message: "Hospital name required",
      });
    }

    // check duplicate hospital code
    const existingHospital = await HospitalModel.findOne({
      hospitalCode: hospitalData.hospitalCode,
    });

    if (existingHospital) {
      return res.status(400).json({
        success: false,
        message: "Hospital code already exists",
      });
    }

    // =========================
    //  FILE UPLOAD
    // =========================
    if (req.imageUrl) {
      uploadedPublicId = req.publicId;
      uploadedImageUrl = req.imageUrl;
    }

    // =========================
    //  GENERATE DB NAME
    // =========================
    const cleanName = hospitalData.name.replace(/\s/g, "").slice(0, 3).toLowerCase();

    // HospitalCode me se / aur baaki special characters hata kar (only _ and - allowed) pehle 3 characters
    const cleanCode = hospitalData.hospitalCode.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 3);

    // Total 6 length ka combined name
    const dbName = `${cleanName}${cleanCode}`;

    // =========================
    //  STEP 1: CREATE HOSPITAL (MASTER DB)
    // =========================
    createdHospital = await HospitalModel.create({
      name: hospitalData.name,
      itsBranch: hospitalData?.itsBranch,
      trimmedName: dbName,
      hospitallogo: uploadedImageUrl,
      hospitallogoPublicId: uploadedPublicId,
      hospitalCode: hospitalData.hospitalCode,
      city: hospitalData.city,
      state: hospitalData.state,
      beds: hospitalData?.beds,
      contact: hospitalData?.contact,
      contactNumbers: hospitalData.contactNumbers || [],
      corporateAddress: hospitalData.corporateAddress,
      accondDetails: hospitalData.accondDetails,
      managementDetails: hospitalData.managementDetails,
      email: hospitalData.email,
      website: hospitalData.website,
    });

    // =========================
    //  STEP 2: CONNECT TENANT DB
    // =========================
    const conn = await getConnection(dbName);
    const BranchModel = getBranchModel(conn);



    if (!hospitalData?.itsBranch) {
      //  Parent hospital → multiple branches
      const branches = hospitalData.branches || [];

      for (const branch of branches) {
        const existingBranch = await BranchModel.findOne({
          code: branch?.code,
        });

        if (existingBranch) {
          throw new Error(`Branch code already exists: ${branch.code}`);
        }

        await BranchModel.create({
          city: branch.city,
          state: branch.state,
          name: branch.name,
          location: branch.location,
          contact: branch.contact,
          contactNumbers: branch.contactNumbers || [],
          email: branch.email,
          code: branch?.code,
          beds: branch?.beds,
        });
      }
    } else {
      //  Single branch hospital
      const existingBranch = await BranchModel.findOne({
        code: hospitalData?.hospitalCode,
      });

      if (existingBranch) {
        throw new Error(
          `Branch code already exists: ${hospitalData?.hospitalCode}`
        );
      }

      await BranchModel.create({
        city: hospitalData?.city,
        state: hospitalData?.state,
        name: hospitalData?.name,
        contact: hospitalData?.contact,
        location: hospitalData?.corporateAddress,
        contactNumbers: hospitalData?.contactNumbers || [],
        email: hospitalData?.email,
        code: hospitalData?.hospitalCode,
        beds: hospitalData?.beds,
      });
    }

    // =========================
    //  STEP 4: UPDATE SUGGESTIONS (Master DB)
    // =========================
    if (hospitalData.managementDetails && Array.isArray(hospitalData.managementDetails)) {
      const memberTypes = hospitalData.managementDetails
        .map((m) => m.memberType)
        .filter((val) => typeof val === "string" && val.trim() !== "");

      if (memberTypes.length > 0) {
        await updateSuggestions(MasterConn, "membertype", memberTypes);
      }
    }

    // =========================
    // SUCCESS RESPONSE
    // =========================
    return res.status(201).json({
      success: true,
      message: "Hospital & branches created successfully",
      data: createdHospital,
    });

  } catch (error) {
    console.error("Error:", error.message);

    // =========================
    //  ROLLBACK
    // =========================
    if (createdHospital) {
      try {
        await HospitalModel.findByIdAndDelete(createdHospital._id);

        if (uploadedPublicId) {
          await cloudinary.uploader.destroy(uploadedPublicId);
        }

        //console.log("Rollback successful");
      } catch (rollbackErr) {
        console.error("Rollback failed:", rollbackErr);
      }
    }

    return res.status(500).json({
      success: false,
      message: error.message || "Something went wrong",
    });
  }
};
export const updateHospitalById = async (req, res) => {
  let uploadedPublicId = null;
  let uploadedImageUrl = null;

  const { id } = req.params;
  let hospitalData = sanitizeHospitalPayload(req.body || {});

  if (!id || !mongoose.isValidObjectId(id)) {
    return res.status(400).json({
      message: "Valid ID is required",
      success: false,
    });
  }

  if (!hospitalData || Object.keys(hospitalData).length === 0) {
    return res.status(400).json({
      message: "No fields provided for update",
      success: false,
    });
  }

  try {
    // =========================
    //  PARSE JSON FIELDS
    // =========================
    if (typeof hospitalData.branches === "string") {
      hospitalData.branches = JSON.parse(hospitalData.branches);
    }

    if (typeof hospitalData.accondDetails === "string") {
      hospitalData.accondDetails = JSON.parse(hospitalData.accondDetails);
    }

    if (typeof hospitalData.managementDetails === "string") {
      hospitalData.managementDetails = JSON.parse(hospitalData.managementDetails);
    }

    if (typeof hospitalData.ipAddresses === "string") {
      try {
        hospitalData.ipAddresses = JSON.parse(hospitalData.ipAddresses);
      } catch (err) {
        hospitalData.ipAddresses = [];
      }
    }

    // =========================
    //  FIND EXISTING HOSPITAL
    // =========================
    const hospital = await HospitalModel.findOne({
      _id: id,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        message: "Hospital Not Found",
        success: false,
      });
    }

    // =========================
    //  HANDLE IMAGE UPLOAD
    // =========================
    if (req.imageUrl) {
      uploadedPublicId = req.publicId;
      uploadedImageUrl = req.imageUrl;

      // delete old image using publicId
      if (hospital?.hospitallogoPublicId) {
        await cloudinary.uploader.destroy(hospital.hospitallogoPublicId);
      }
    }

    // =========================
    //  REMOVE IMAGE (if requested)
    // =========================
    if (hospitalData?.removeHospitalLogo === true || hospitalData?.removeHospitalLogo === "true") {
      if (hospital?.hospitallogoPublicId) {
        await cloudinary.uploader.destroy(hospital.hospitallogoPublicId);
      }
      hospitalData.hospitallogo = null;
      hospitalData.hospitallogoPublicId = null;
    }

    // =========================
    //  PREPARE UPDATE OBJECT
    // =========================
    const updatePayload = {
      ...hospitalData,
    };

    if (uploadedImageUrl) {
      updatePayload.hospitallogo = uploadedImageUrl;
      updatePayload.hospitallogoPublicId = uploadedPublicId;
    }

    // =========================
    //  UPDATE
    // =========================
    const result = await HospitalModel.findOneAndUpdate(
      { _id: id, isDeleted: false },
      { $set: updatePayload },
      { new: true }
    );

    if (!result) {
      return res.status(404).json({
        message: "Hospital Not Found",
        success: false,
      });
    }

    // =========================
    //  UPDATE SUGGESTIONS (Master DB)
    // =========================
    if (hospitalData.managementDetails && Array.isArray(hospitalData.managementDetails)) {
      const memberTypes = hospitalData.managementDetails
        .map((m) => m.memberType)
        .filter((val) => typeof val === "string" && val.trim() !== "");

      if (memberTypes.length > 0) {
        await updateSuggestions(MasterConn, "membertype", memberTypes);
      }
    }

    // =========================
    //  RESPONSE
    // =========================
    return res.status(200).json({
      message: "Hospital updated successfully",
      success: true,
      data: result,
    });

  } catch (error) {
    console.error("Error in updating hospital:", error);

    // rollback new upload if error
    if (uploadedPublicId) {
      await cloudinary.uploader.destroy(uploadedPublicId);
    }

    return res.status(500).json({
      message: error.message || "Internal Server Error",
      success: false,
    });
  }
};
export const createBranch = async (req, res) => {
  try {
    const user = req.user;
    const hospitalId = req.params.id;

    const {
      city,
      state,
      name,
      location,
      contact,
      contactNumbers,
      email,
      code,
      beds,
    } = req.body;

    //  Validate hospital
    const hospital = await HospitalModel.findById(hospitalId);
    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    if (!code) {
      return res.status(400).json({
        success: false,
        message: "Code is required",
      });
    }

    //  Tenant DB connection
    const conn = await getConnection(hospital.trimmedName);
    const BranchModel = getBranchModel(conn);

    //  Duplicate check
    const existingBranch = await BranchModel.findOne({ code });
    if (existingBranch) {
      return res.status(400).json({
        success: false,
        message: "Branch code already exists",
      });
    }

    //  Step 1: Create branch
    const createdBranch = await BranchModel.create({
      hospital: hospital._id,
      city,
      state,
      name,
      location,
      contact,
      contactNumbers,
      email,
      code,
      beds,
    });

    auditLog({
      action: "BRANCH_INSERT",
      event: "ADD",
      module: "Branch",
      role: req.user?.type,
      name: req.user?.name,
      userId: req.user?.id,
      customMessage: `Branch "${name}" created for hospital "${hospital.name}"`,
      newData: createdBranch,
      ip: req.userIp,
    });

    try {
      //  Step 2: Update master DB
      await HospitalModel.findByIdAndUpdate(hospital._id, {
        $inc: { branchCount: 1 },
      });
    } catch (err) {
      // Rollback (manual)
      await BranchModel.findByIdAndDelete(createdBranch._id);

      throw new Error("Failed to update hospital, branch rolled back");
    }
    //  Audit log (non-blocking)
    auditLog({
      name: user?.name,
      userId: user?.id,
      ip: req.userIp,
      action: "CREATE_BRANCH",
      userId: user?._id,
      role: user?.type,
      module: "Branch",
      customMessage: `Branch ${name} created`,
    });

    return res.status(201).json({
      success: true,
      message: "Branch created successfully",
      data: {
        ...createdBranch.toObject(),
        hospital,
      },
    });
  } catch (error) {
    console.error("Create Branch Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Something went wrong",
    });
  }
};
export const updateBranch = async (req, res) => {
  try {

    const user = req.user;

    let {
      city,
      state,
      name,
      location,
      contact,
      contactNumbers,
      email,
      code,
      beds,
    } = req.body;

    const { hosId, branchId } = req.query
    //  Validate ObjectIds
    if (!hosId || !branchId || !mongoose.Types.ObjectId.isValid(hosId) || !mongoose.Types.ObjectId.isValid(branchId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid branchId or Invalid hospitalId ",
      });
    }


    // Check hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // Get tenant DB connection
    const conn = await getConnection(hospital.trimmedName);

    //  Get Branch Model
    const BranchModel = await getBranchModel(conn);

    const branch = await BranchModel.findById(branchId);

    if (!branch) {
      return res.status(404).json({
        success: false,
        message: "Branch not found",
      });
    }

    if (name !== undefined) branch.name = name;
    if (code !== undefined) branch.code = code;
    if (city !== undefined) branch.city = city;
    if (state !== undefined) branch.state = state;
    if (location !== undefined) branch.location = location;
    if (contact !== undefined) branch.contact = contact;
    if (contactNumbers !== undefined) branch.contactNumbers = contactNumbers;
    if (email !== undefined) branch.email = email;
    if (beds !== undefined) branch.beds = beds;

    const savedBranch = await branch.save();

    //  Audit log
    await auditLog({
      name: user?.name || "Unknown",
      userId: user?.id,
      ip: req.userIp,
      action: "UPDATE_BRANCH",
      role: user?.type,
      module: "Branch",
      customMessage: `Branch ${branch.name} updated by ${user?.type}`,
    });

    return res.status(200).json({
      success: true,
      message: "Branch updated successfully",
      data: savedBranch,
    });
  } catch (error) {
    console.error("Update Branch Error:", error);
    return res.status(500).json({
      success: false,
      message: "Something went wrong",
      error: error.message,
    });
  }
};

export const updateHospital = async (req, res) => {
  try {
    const hospitalData = sanitizeHospitalPayload(req.body || {});
    if (!hospitalData || Object.keys(hospitalData).length === 0) {
      return res
        .status(400)
        .json({ message: "Missing request body", success: false });
    }

    const { keyToUpdate, trimmedName, ...updateDoc } = hospitalData;
    if (!keyToUpdate) {
      return res
        .status(400)
        .json({ message: "Missing keyToUpdate", success: false });
    }
    if (!trimmedName) {
      return res
        .status(400)
        .json({ message: "Missing trimmedName", success: false });
    }

    if (Object.keys(updateDoc).length === 0) {
      return res
        .status(400)
        .json({ message: "No fields provided for update", success: false });
    }

    const result = await Hospital.updateOne(
      { trimmedName, isDeleted: { $ne: true } },
      { $set: updateDoc },
    );

    if (result.matchedCount === 0) {
      return res
        .status(404)
        .json({ message: "No hospital found with this name", success: false });
    }
    if (result.modifiedCount === 0) {
      return res.status(200).json({
        message:
          "Document matched but no changes were made (maybe the new value is the same).",
        success: false,
      });
    }

    return res
      .status(200)
      .json({ message: "Hospital updated successfully", success: true });
  } catch (error) {
    console.error("Unexpected server error:", error);
    return res.status(500).json({
      message: "Internal Server Error",
      success: false,
      error: error.message,
    });
  }
};

export const getAllHospitalBranches = async (req, res) => {
  try {
    const { id } = req.params;
    const userType = req.user?.type?.toLowerCase();
    let query = { isDeleted: false };

    // Validate hospitalId
    if (!id || !mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid hospital ID",
      });
    }

    // Check hospital exists (master DB)
    const hospital = await HospitalModel.findOne({
      _id: id,
      isDeleted: false,
    }).select("trimmedName").lean();


    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }
    // const conn = await getConnection(hospital?.trimmedName)
    // const BranchModel = await getBranchModel(conn)

    //  TEAM LEADER FLOW
    if (userType === "teamleader") {
      const userBranches = req.user?.branches;

      if (!userBranches || userBranches.length === 0) {
        return res.status(400).json({
          message: "No branches assigned to this team leader",
          success: false,
        });
      }

      query._id = { $in: userBranches };
    }

    // COMMON QUERY
    const conn = await getConnection(hospital?.trimmedName)
    const BranchModel = await getBranchModel(conn)

    const result = await BranchModel.find(query)
      .sort({ createdAt: -1 })
      .lean(); // performance boost

    if (!result || result.length === 0) {
      return res.status(404).json({
        message: "No branches found",
        success: false,
      });
    }

    return res.status(200).json({
      message: "Branches fetched successfully",
      data: result || [],
      success: true,
    });

  } catch (error) {
    console.error("getAllHospitalBranches error:", error);

    return res.status(500).json({
      message: "Internal Server Error",
      success: false,
      error: error.message,
    });
  }
};
export const getSingleBranch = async (req, res) => {
  try {
    const { id, hosId } = req.params;

    // Validate IDs
    if (
      !id ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(id) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Check hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // Get tenant DB connection
    const conn = await getConnection(hospital.trimmedName);


    const Suggestion = getSuggestionsModel(conn);
    const Department = getDepartmentModel(conn);
    const Doctor = getDoctorModel(conn);
    const Empanelment = getEmpanelmentModel(conn);
    const LabTest = getLabTestModel(conn);
    const IPDAndDayCare = getIPDAndDayCareModel(conn);
    const Procedure = getProcedureModel(conn);
    const Incharge = getInchargeModel(conn);
    const CodeAnnouncement = getCodeAnnoucementModel(conn);
    const Branch = getBranchModel(conn);
    const [
      branch,
      departments,
      doctors,
      empanelmentList,
      labtestList,
      ipdList,
      dayCareList,
      procedureList,
      inchargeList,
      codeAlertsList,
      suggestion
    ] = await Promise.all([

      // Branch
      Branch.findOne({ _id: id, isDeleted: false }).lean(),

      // Departments
      Department.find({ branch: id, isDeleted: false })
        .populate(pop("doctors", Doctor, "name"))
        .sort({ createdAt: -1 })
        .lean(),

      // Doctors (MAIN FIX HERE)
      Doctor.find({ branch: id, isDeleted: false })
        .populate(pop("department", Department, "name"))
        .populate(pop("specialties", Suggestion))
        .populate(pop("surgeries", Suggestion))
        .select("-slots") // exclude heavy fields
        .sort({ createdAt: -1 })
        .lean(),

      // Empanelment
      Empanelment.find({ branch: id, isDeleted: false })
        .populate(pop("coverageOptions.treatableAreas", Suggestion))
        .sort({ createdAt: -1 })
        .lean(),

      // Lab Tests
      LabTest.find({ branch: id, isDeleted: false })
        .populate(pop("serviceGroup", Suggestion)) //  change if different model
        .sort({ createdAt: -1 })
        .lean(),

      // IPD
      IPDAndDayCare.find({
        branch: id,
        type: "ipd",
        isDeleted: false,
      })
        .populate(pop("category", Suggestion)) //  change if different model
        .sort({ createdAt: -1 })
        .lean(),

      // DayCare
      IPDAndDayCare.find({
        branch: id,
        type: "dayCare",
        isDeleted: false,
      })
        .populate(pop("category", Suggestion))
        .sort({ createdAt: -1 })
        .lean(),

      // Procedure
      Procedure.find({ branch: id, isDeleted: false })
        .populate(pop("doctorIds", Doctor))
        .populate(pop("category", Suggestion)) //  adjust if needed
        .sort({ createdAt: -1 })
        .lean(),

      // Incharge
      Incharge.find({ branch: id, isDeleted: false })
        .populate(pop("department", Department))
        .populate(pop("serviceType", Suggestion)) //  adjust if needed
        .sort({ createdAt: -1 })
        .lean(),

      // Code Alerts
      CodeAnnouncement.find({ branch: id, isDeleted: false })
        .sort({ createdAt: -1 })
        .lean(),
      Suggestion.find({ isDeleted: false })
        .select("type value")
        .sort({ createdAt: -1 })
        .lean()
    ]);

    // Check branch exists
    if (!branch) {
      return res.status(404).json({
        success: false,
        message: "Branch not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        branch,
        departments,
        doctors,
        empanelmentList,
        labtestList,
        ipdList,
        dayCareList,
        procedureList,
        inchargeList,
        codeAlertsList,
        suggestion
      },
    });
  } catch (error) {
    console.error("getSingleBranch error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};
export const getSingleBranchForForms = async (req, res) => {
  try {
    const { id, hosId } = req.params;

    // Validate IDs
    if (
      !id ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(id) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Check hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // Get tenant DB connection
    const conn = await getConnection(hospital.trimmedName);


    const Department = getDepartmentModel(conn);
    const Doctor = getDoctorModel(conn);
    const Branch = getBranchModel(conn);
    const [
      branch,
      departments,
      doctors,
    ] = await Promise.all([

      // Branch
      Branch.findOne({ _id: id, isDeleted: false }).lean(),

      // Departments
      Department.find({ branch: id, isDeleted: false })
        .populate(pop("doctors", Doctor, "name opdDays unavailableDates timings degrees experience consultationCharges"))
        .sort({ createdAt: -1 })
        .lean(),

      // Doctors (MAIN FIX HERE)
      Doctor.find({ branch: id, isDeleted: false })
        .select("-slots") // exclude heavy fields
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    // Check branch exists
    if (!branch) {
      return res.status(404).json({
        success: false,
        message: "Branch not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        branch,
        departments,
        doctors
      },
    });
  } catch (error) {
    console.error("getSingleBranch error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};
export const getBranchesByRole = async (req, res) => {
  try {
    const userId = req.user.id; // auth middleware se aa raha hoga
    const { hosId } = req.query;
    // Validate IDs
    if (
      !userId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(userId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Check hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const user = await AdminAndAgentModel.findById(userId)
      .select("branches")
      .lean();

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Get tenant DB connection
    const conn = await getConnection(hospital.trimmedName);

    const BranchModel = getBranchModel(conn);

    const branchIds = user.branches?.map(item => item.branchId) || [];

    const branches = await BranchModel.find({
      _id: { $in: branchIds },
      isDeleted: false
    }).lean();

    return res.status(200).json({
      data: branches
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
};
export const getDoctorsByDepId = async (req, res) => {
  try {
    const { depId } = req.params;

    // 1. Validation: Check if depId is provided or valid
    if (!depId || depId === "undefined" || depId === "null") {
      return res.status(400).json({
        success: false,
        message: "Department ID is required to fetch doctors.",
      });
    }

    // 2. Database Query
    const doctors = await Doctor.find({ departmentId: depId });

    // 3. Handle Empty Results
    if (!doctors || doctors.length === 0) {
      return res.status(200).json({
        success: true,
        data: [],
        message: "No doctors assigned to this department.",
      });
    }

    return res.status(200).json({ success: true, data: doctors });
  } catch (error) {
    // 4. Catch unexpected server/DB errors
    console.error("SYSTEM ERROR:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error. Please try again later.",
    });
  }
};


export const getDoctorFullProfile = async (req, res) => {
  try {
    const { id } = req.params;
    const { hosId } = req.query

    // Validate IDs
    if (
      !id ||
      !mongoose.Types.ObjectId.isValid(id)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const DoctorModel = await getDoctorModel(conn)
    const ProcedureModel = await getProcedureModel(conn)
    const EmpanelmentModel = await getEmpanelmentModel(conn)
    const DepartmentModel = await getDepartmentModel(conn)
    const BranchModel = await getBranchModel(conn)
    const Suggestion = getSuggestionsModel(conn);
    const pop = (path, model) => ({ path, model });
    // Doctor basic info
    const doctor = await DoctorModel.findById(id)
      .populate(pop("specialties", Suggestion))
      .populate(pop("surgeries", Suggestion))
      .populate(pop("department", DepartmentModel))
      .populate(pop("branch", BranchModel))
      .lean();

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found",
      });
    }

    //  Procedures assigned to doctor
    const procedures = await ProcedureModel.find({
      doctorIds: id,
      isDeleted: false,
    })

      .populate(pop("department", DepartmentModel))

      .populate(pop("category", Suggestion))
      .populate(pop("empanelmentType", Suggestion))
      .select("name duration ratesCharges empanelmentType department category")
      .lean();

    //  Empanelments where doctor exists in coverageOptions
    const empanelments = await EmpanelmentModel.find({
      "coverageOptions.doctor._id": id,
      isDeleted: false,
    })
      .populate(pop("coverageOptions.doctor", DoctorModel))
      .populate(pop("coverageOptions.department", DepartmentModel))
      .populate(pop("coverageOptions.treatableAreas", Suggestion))
      .select("policyName typeOfCoverage coverageOptions")
      .lean();

    // Filter only that doctor's coverage options
    const filteredEmpanelments = empanelments.map((emp) => ({
      ...emp,
      coverageOptions: emp.coverageOptions.filter(
        (opt) => opt?.doctor?._id?.toString() === id
      ),
    }));

    //  Attach data
    doctor.procedures = procedures;
    doctor.empanelments = filteredEmpanelments;

    return res.status(200).json({
      success: true,
      data: doctor,
    });
  } catch (error) {
    console.error("Doctor full profile error:", error);

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};
export const addDoctor = async (req, res) => {
  let uploadedPublicId = null;
  let uploadedImageUrl = null;
  let session;

  // //console.log("Request body:", req.body);
  try {
    const { branchId, hosId } = req.query;

    if (
      !branchId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(branchId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    if (req.imageUrl) {
      uploadedPublicId = req.publicId;
      uploadedImageUrl = req.imageUrl;
    }

    const conn = await getConnection(hospital.trimmedName);

    session = await conn.startSession();
    session.startTransaction();

    const BranchModel = getBranchModel(conn);
    const DepartmentModel = getDepartmentModel(conn);
    const DoctorModel = getDoctorModel(conn);

    const branch = await BranchModel.findOne({
      _id: branchId,
      isDeleted: false,
    });

    if (!branch) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(404).json({
        success: false,
        message: "Branch not found",
      });
    }

    const body = req.body;

    const specialties = parseJSON(body.specialties, []);
    const surgeries = parseJSON(body.surgeries, []);
    const degrees = parseJSON(body.degrees, []);
    const customDegrees = parseJSON(body.customDegrees, []);
    const timings = parseJSON(body.timings, {});
    const videoConsultation = parseJSON(body.videoConsultation, {});
    const departmentObj = parseJSON(body.department, null);

    let depId = null;

    if (departmentObj?._id) {
      depId = departmentObj._id;
    } else if (
      typeof body.department === "string" &&
      mongoose.Types.ObjectId.isValid(body.department)
    ) {
      depId = body.department;
    }

    if (depId) {
      const departmentExists = await DepartmentModel.findOne({
        _id: depId,
        branch: branchId,
        isDeleted: false,
      });

      if (!departmentExists) depId = null;
    }

    if (!body.name) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(401).json({
        success: false,
        message: "Name are required",
      });
    }

    let checkUsername = ""
    let flag = false

    if (body.username) {
      checkUsername = await AdminAndAgentModel.findOne({
        username: body.username,
        isDeleted: false,
      }).lean();

    }

    if (checkUsername) {
      await session.abortTransaction();
      await session.endSession();
      return res.status(400).json({
        success: false,
        message: "Username already exists. Please choose another.",
      });
    }

    let hashPassword = null;
    if (body?.password) {
      hashPassword = await bcrypt.hash(body?.password, 10);
    }

    const doctorData = {
      hospital: branch.hospital,
      branch: branchId,
      department: depId,
      name: body.name,
      username: body.username,
      password: hashPassword,
      type: body?.type,
      designation: body.designation,
      specialization: body?.specialization,
      title: body.title,
      opdNo: body.opdNo,
      averagePatientTime: body?.averagePatientTime,
      maxPatientsHandled: body?.maxPatientsHandled,
      profilePicture: uploadedImageUrl
        ? {
          imagePath: uploadedImageUrl,
          imageId: uploadedPublicId,
        }
        : null,
      degrees,
      customDegrees,
      specialties,
      surgeries,
      experience: Number(body.experience) || 0,
      paName: body.paName,
      paContactNumber: body.paContactNumber,
      extensionNumber: body.extensionNumber,
      consultationCharges: Number(body.consultationCharges) || 0,
      contactNumber: body.contactNumber,
      whatsappNumber: body.whatsappNumber,
      countryCode: body.countryCode || "+91",
      additionalInfo: body.additionalInfo,
      floor: body.floor,
      opdDays: body.opdDays
        ? body.opdDays.split(",").map((d) => d.trim())
        : [],
      isEnabled: body.isEnabled === true || body.isEnabled === "true",
      teleMedicine: body?.teleMedicine,
      timings: {
        morning: {
          start: timings?.morning?.from || "",
          end: timings?.morning?.to || "",
        },
        evening: {
          start: timings?.evening?.from || "",
          end: timings?.evening?.to || "",
        },
        custom: {
          start: timings?.custom?.from || "",
          end: timings?.custom?.to || "",
        },
      },
      videoConsultation: {
        enabled: videoConsultation?.enabled === true,
        charges: Number(videoConsultation?.charges) || 0,
        days: videoConsultation?.days,
        timeSlot: videoConsultation?.timeSlot || "",
        startTime: videoConsultation?.startTime || "",
        endTime: videoConsultation?.endTime || "",
      },
    };

    doctorData.surgeries = await updateSuggestions(conn, "surgery", doctorData.surgeries);
    doctorData.specialties = await updateSuggestions(conn, "speciality", doctorData.specialties);
    doctorData.slots = await generateDoctorSlots(doctorData);

    // //console.log("doctorData", doctorData);



    // //console.log("Creating doctor with data:", doctorData);
    const createdDoctor = await DoctorModel.create([doctorData], { session });

    // return res.status(301).json({
    //   success: false,
    //   message: "Error to Create Doctor Panel . Please try again.",
    // });
    const doctor = createdDoctor[0];

    if (depId) {
      await DepartmentModel.findByIdAndUpdate(
        depId,
        {
          $addToSet: {
            doctors: doctor._id,
          },
        },
        { session }
      );
    }

    let adminAgent = null;
    if (body.username && body.password) {
      adminAgent = await AdminAndAgentModel.create({
        name: doctorData.name,
        username: doctorData.username,
        password: doctorData.password,
        type: "doctor",
        branches: [{ branchId }],
        hospitals: [
          {
            hospitalId: hospital._id,
            name: hospital.name,
          },
        ],
        refId: doctor._id,
      });
    }




    await session.commitTransaction();
    await session.endSession();

    if (adminAgent) {
      auditLog({
        action: "Doctor_INSERT",
        event: "ADD",
        module: "Doctor",
        role: req.user?.type,
        name: req.user?.name,
        userId: req.user?.id,
        customMessage: `Doctor "${doctorData.name}" created`,
        ip: req.userIp,
      });

      return res.status(201).json({
        success: true,
        message: "Doctor added successfully",
      });
    }

    return res.status(201).json({
      success: false,
      status: 200,
      message: "Doctor added successfully",
    });

  } catch (error) {
    if (uploadedPublicId) {
      try {
        await cloudinary.uploader.destroy(uploadedPublicId);
      } catch { }
    }

    if (session) {
      try {
        await session.abortTransaction();
        await session.endSession();
      } catch { }
    }

    //console.log("Add Doctor Error:", error);

    return res.status(500).json({
      success: false,
      message: error?.message || "Internal Server Error",
      error: error.message,
    });
  }
};
export const updateDoctor = async (req, res) => {
  let uploadedPublicId = null;
  let uploadedImageUrl = null;
  let session;

  try {

    const { id } = req.params;
    const { hosId } = req.query;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Doctor ID is required",
      });
    }

    if (!hosId || !mongoose.Types.ObjectId.isValid(hosId)) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // =============================
    // VALIDATE HOSPITAL
    // =============================

    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    })
      .lean()?.select("name trimmedName")

    if (!hospital) {

      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const conn = await getConnection(hospital.trimmedName);
    session = await conn.startSession();
    session.startTransaction();

    const DepartmentModel = getDepartmentModel(conn);
    const DoctorModel = getDoctorModel(conn);

    // =============================
    // FIND DOCTOR
    // =============================

    const doctor = await DoctorModel.findById(id).populate({ path: "department", model: DepartmentModel, select: "name" }).session(session);


    let updateDoctorObjectInACA = {
      "Department": doctor?.department?.name,
      "DoctorName": "",
      "OPD_Timings": "",
      "Days": "",
      "Fees": "",
      "hospital": ""
    }

    if (!doctor || doctor.isDeleted) {
      await session.abortTransaction();
      await session.endSession();

      return res.status(404).json({
        success: false,
        message: "Doctor not found",
      });
    }

    const body = req.body;

    // =============================
    // SAFE JSON PARSER
    // =============================

    const parseJSON = (value, fallback) => {
      try {
        if (!value) return fallback;

        if (typeof value === "object") return value;

        return typeof value === "string" &&
          (value.startsWith("{") || value.startsWith("["))
          ? JSON.parse(value)
          : value;
      } catch (e) {
        return fallback;
      }
    };

    const specialties = parseJSON(
      body.specialties,
      doctor.specialties
    );

    const surgeries = parseJSON(
      body.surgeries,
      doctor.surgeries
    );

    const degrees = parseJSON(
      body.degrees,
      doctor.degrees
    );

    const customDegrees = parseJSON(
      body.customDegrees,
      doctor.customDegrees
    );

    const timings = parseJSON(
      body.timings,
      doctor.timings
    );

    const videoConsultation = parseJSON(
      body.videoConsultation,
      doctor.videoConsultation
    );

    // =============================
    // IMAGE UPDATE
    // =============================

    if (req.imageUrl) {
      uploadedPublicId = req.publicId;
      uploadedImageUrl = req.imageUrl;

      // delete old image
      if (doctor.profilePicture?.imageId) {
        await cloudinary.uploader.destroy(
          doctor.profilePicture.imageId
        );
      }

      doctor.profilePicture = {
        imagePath: uploadedImageUrl,
        imageId: uploadedPublicId,
      };
    }

    // REMOVE PROFILE PIC
    if (body.removeProfilePicture === "true") {
      if (doctor.profilePicture?.imageId) {
        await cloudinary.uploader.destroy(
          doctor.profilePicture.imageId
        );
      }

      doctor.profilePicture = null;
    }

    // DEPARTMENT CHANGE
    let newDepId = body.department;

    if (newDepId && mongoose.isValidObjectId(newDepId)) {
      if (doctor.department?.toString() !== newDepId) {

        // REMOVE FROM OLD DEPARTMENT
        if (doctor?.department) {
          await DepartmentModel.findByIdAndUpdate(
            doctor.department,
            {
              $pull: {
                doctors: doctor._id,
              },
            },
            { session }
          );
        }

        // ADD TO NEW DEPARTMENT
        const updatedDep = await DepartmentModel.findByIdAndUpdate(
          newDepId,
          {
            $addToSet: {
              doctors: doctor._id,
            },
          },
          { new: true, session }
        );

        if (!updatedDep) {
          throw new Error("Department not found");
        }

        doctor.department = newDepId;
        updateDoctorObjectInACA.Department = updatedDep.name;
      }
    }

    // UPDATE SUGGESTIONS
    const surgeryIds = await updateSuggestions(
      conn,
      "surgery",
      surgeries
    );

    const specialityIds = await updateSuggestions(
      conn,
      "speciality",
      specialties
    );

    doctor.surgeries = surgeryIds;
    doctor.specialties = specialityIds;


    doctor.name = body.name ?? doctor.name;
    doctor.username = body.username ?? doctor.username;
    doctor.title = body.title ?? doctor.title;
    doctor.designation = body.designation ?? doctor.designation;
    doctor.opdNo = body.opdNo ?? doctor.opdNo;

    doctor.opdDays = body.opdDays
      ? body.opdDays.split(",").map((d) => d.trim())
      : doctor.opdDays;

    doctor.specialization =
      body.specialization ?? doctor.specialization;

    doctor.subDepartment =
      body.subDepartment ?? doctor.subDepartment;


    doctor.type = body.type ?? doctor.type;

    doctor.averagePatientTime =
      body?.averagePatientTime ??
      doctor?.averagePatientTime;

    doctor.maxPatientsHandled =
      body?.maxPatientsHandled ??
      doctor?.maxPatientsHandled;

    doctor.experience =
      body.experience !== undefined
        ? Number(body.experience)
        : doctor.experience;

    doctor.consultationCharges =
      body.consultationCharges !== undefined
        ? Number(body.consultationCharges)
        : doctor.consultationCharges;

    doctor.floor = body.floor ?? doctor.floor;

    doctor.contactNumber =
      body.contactNumber ?? doctor.contactNumber;

    doctor.whatsappNumber =
      body.whatsappNumber ?? doctor.whatsappNumber;

    doctor.countryCode =
      body.countryCode ?? doctor.countryCode;

    doctor.extensionNumber =
      body.extensionNumber ?? doctor.extensionNumber;

    doctor.paName = body.paName ?? doctor.paName;

    doctor.paContactNumber =
      body.paContactNumber ?? doctor.paContactNumber;

    doctor.additionalInfo =
      body.additionalInfo ?? doctor.additionalInfo;

    doctor.teleMedicine =
      body.teleMedicine ?? doctor.teleMedicine;

    doctor.degrees = degrees;
    doctor.customDegrees = customDegrees;

    let updatedPassword = null;

    if (body.password) {
      updatedPassword = await bcrypt.hash(body.password, 10);

      doctor.password = updatedPassword;
    }

    // =============================
    // VIDEO CONSULTATION
    // =============================

    doctor.videoConsultation = {
      enabled: videoConsultation?.enabled === true,

      timeSlot:
        videoConsultation?.timeSlot ||
        doctor.videoConsultation?.timeSlot,

      charges:
        Number(videoConsultation?.charges) || 0,

      startTime:
        videoConsultation?.startTime ||
        doctor.videoConsultation?.startTime,

      endTime:
        videoConsultation?.endTime ||
        doctor.videoConsultation?.endTime,

      days: videoConsultation?.days
        ? Array.isArray(videoConsultation.days)
          ? videoConsultation.days
          : videoConsultation.days
            .split(",")
            .map((d) => d.trim())
        : [],
    };

    // =============================
    // TIMINGS
    // =============================

    doctor.timings = {
      morning: {
        start:
          timings?.morning?.from ||
          timings?.morning?.start ||
          "",

        end:
          timings?.morning?.to ||
          timings?.morning?.end ||
          "",
      },

      evening: {
        start:
          timings?.evening?.from ||
          timings?.evening?.start ||
          "",

        end:
          timings?.evening?.to ||
          timings?.evening?.end ||
          "",
      },

      custom: {
        start:
          timings?.custom?.from ||
          timings?.custom?.start ||
          "",

        end:
          timings?.custom?.to ||
          timings?.custom?.end ||
          "",
      },
    };

    doctor.isEnabled =
      body.isEnabled === "true" ||
      body.isEnabled === true;

    doctor.slots = await generateDoctorSlots(doctor);

    // =============================
    // SAVE DOCTOR
    // =============================

    await doctor.save({ session });

    // =============================
    // UPDATE ADMIN SCHEMA
    // =============================

    const adminUpdateData = {
      branches: [
        {
          branchId: doctor?.branch,
        },
      ],
      hospitals: [
        {
          hospitalId: hospital._id,
          name: hospital.name,
        },
      ],
      name: doctor.name,
      username: doctor.username,
      refId: doctor._id,
      type: "doctor",
    };

    if (updatedPassword) {
      adminUpdateData.password = updatedPassword;
    }

    const adminUser = await AdminAndAgentModel.findOneAndUpdate(
      {
        refId: doctor._id,
        type: "doctor",
      },
      {
        $set: adminUpdateData,
      },
      {
        upsert: true,
        new: true,
      }
    );
    // =============================
    // COMMIT
    // =============================

    if (!adminUser) {
      return res.status(401).json({
        success: false,
        message: "Error To Create Doctor",
      });
    }


    updateDoctorObjectInACA.DoctorName = doctor?.name;
    updateDoctorObjectInACA.Fees = doctor?.consultationCharges;
    updateDoctorObjectInACA.hospital = hospital?.name;
    updateDoctorObjectInACA.Days = (doctor?.opdDays || []).join(",")
    updateDoctorObjectInACA.OPD_Timings = `${doctor?.timings?.morning?.start || ""
      } - ${doctor?.timings?.morning?.end || ""
      }, ${doctor?.timings?.evening?.start || ""
      } - ${doctor?.timings?.evening?.end || ""
      }`;

    setImmediate(async () => {
      try {
        await connecttoAca(updateDoctorObjectInACA);
      } catch (err) {
        console.error("ACA sync failed:", err);
      }
    });

    await session.commitTransaction();
    await session.endSession();
    const actorRole = req.user?.type || "Unknown";

    const actorName =
      req.user?.name || "Unknown User";

    auditLog({
      action: "UPDATE_DOCTOR",
      module: "DoctorManagement",
      event: "UPDATE",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" Update doctor "${doctor.name}".`,
      name: actorName,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(200).json({
      success: true,
      message: "Doctor updated successfully",
    });

  } catch (error) {

    try {
      if (session?.inTransaction()) {
        await session.abortTransaction();
      }
    } catch (abortError) {
      console.error(
        "Transaction abort error:",
        abortError
      );
    }

    if (session) {
      await session.endSession();
    }
  }
};

export const updateDoctorStatus = async (req, res) => {
  try {

    const { id } = req.params;

    const { hosId, currentStatus } = req.query;

    const { unavailableDates } = req.body;

    // Validate doctor id + status
    if (!id || currentStatus === undefined) {
      return res.status(400).json({
        success: false,
        message:
          "Doctor ID and currentStatus are required",
      });
    }

    // Validate hospital id
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId is required",
      });
    }

    // Validate hospital
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // Dynamic DB connection
    const conn =
      await getConnection(hospital.trimmedName);

    const DoctorModel =
      getDoctorModel(conn);

    // Dynamic update object
    const updateData = {
      isEnabled: currentStatus,
    };

    // Only update unavailableDates
    // if field exists
    if (
      unavailableDates &&
      Array.isArray(unavailableDates)
    ) {
      updateData.unavailableDates =
        unavailableDates;
    }

    // Update doctor
    const doctor =
      await DoctorModel.findByIdAndUpdate(
        id,
        {
          $set: updateData,
        },
        {
          new: true,
        }
      );

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found",
      });
    }

    // Actor Info
    const actorRole =
      req.user?.type || "Unknown";

    const actorName =
      req.user?.name || "Unknown User";

    // Audit Log
    auditLog({
      action: "UPDATE_DOCTOR",
      module: "DoctorManagement",
      event: "UPDATE",
      role: actorRole,
      customMessage:
        `${actorRole} "${actorName}" updated doctor "${doctor.name}" status.`,
      name: actorName,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent:
        req.headers["user-agent"],
    });

    // Populate doctor
    const populatedDoctor =
      await DoctorModel.findById(id)
        .populate({ model: getDepartmentModel(conn), path: "department", select: "name" });

    return res.status(200).json({
      success: true,
      message:
        "Doctor updated successfully",
      data: populatedDoctor,
    });

  } catch (error) {

    // console.error(
    //   "Update doctor error:",
    //   error
    // );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};
export const removeDoctor = async (req, res) => {
  try {
    const { id } = req.params;
    const { hosId } = req.query;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Valid Doctor ID is required",
      });
    }

    if (!hosId || !mongoose.Types.ObjectId.isValid(hosId)) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital ID is required",
      });
    }

    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const conn = await getConnection(hospital.trimmedName);

    const DoctorModel = getDoctorModel(conn);
    const DepartmentModel = getDepartmentModel(conn);

    // Check doctor first
    const doctor = await DoctorModel.findOne({
      _id: id,
      isDeleted: false,
    });

    if (!doctor) {
      return res.status(404).json({
        success: false,
        message: "Doctor not found",
      });
    }

    // Soft delete doctor
    doctor.isDeleted = true;
    await doctor.save();

    // Remove doctor from departments
    await DepartmentModel.updateMany(
      { doctors: doctor._id },
      {
        $pull: {
          doctors: doctor._id,
        },
      }
    );

    // Soft delete login account if exists
    if (doctor.username) {
      await AdminAndAgentModel.findOneAndUpdate(
        {
          refId: doctor._id,
          type: "doctor",
        },
        {
          $set: {
            isDeleted: true,
          },
        }
      );
    }

    // Audit Log
    auditLog({
      action: "DELETE_DOCTOR",
      module: "DoctorManagement",
      event: "DELETE",
      role: req.user?.type || "Unknown",
      customMessage: `${req.user?.type || "Unknown"} "${req.user?.name || "Unknown User"}" deleted doctor "${doctor.name}".`,
      name: req.user?.name,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(200).json({
      success: true,
      message: "Doctor deleted successfully",
    });
  } catch (error) {
    console.error("Remove Doctor Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};
export const addDepartment = async (req, res) => {
  try {


    const { branchId, hosId } = req.query;
    const { name, doctors = [] } = req.body;


    // Validate IDs
    if (
      !branchId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(branchId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    if (!name) {
      return res.status(400).json({
        message: "Department name is required",
        success: false,
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }
    const conn = await getConnection(hospital.trimmedName);

    const BranchModel = getBranchModel(conn);
    const DepartmentModel = getDepartmentModel(conn);
    const DoctorModel = getDoctorModel(conn);

    const branch = await BranchModel.findOne({
      _id: branchId,
      isDeleted: false,
    });

    if (!branch) {
      return res.status(404).json({
        message: "Branch not found",
        success: false,
      });
    }

    // Duplicate Department Check (same branch)
    const existingDepartment = await DepartmentModel.findOne({
      name: name.trim(),
      branch: branchId,
      isDeleted: false,
    });

    if (existingDepartment) {
      return res.status(400).json({
        message: "Department already exists in this branch",
        success: false,
      });
    }

    //Create Department
    const dep = await DepartmentModel.create({
      name,
      branch: branch._id,
      hospital: branch.hospital,
      doctors: [],
    });

    let docIds = [];

    if (doctors.length > 0) {
      for (let doc of doctors) {
        const updatedDoc = await DoctorModel.findByIdAndUpdate(
          doc.id,
          {
            department: dep._id,
          },
          { new: true },
        );

        if (updatedDoc) {
          docIds.push(updatedDoc._id);
        }
      }

      //Update department doctor list
      dep.doctors = docIds;
      await dep.save();
    }

    auditLog({
      action: "DEPARTMENT_INSERT",
      event: "ADD",
      module: "AdminAndAgentModel",
      role: req.user.type,
      customMessage: `${req.user.type} "${req.user.name}" created a new Department "${dep?.name}".`,
      name: req.user.name,
      userId: req.user.id,
      newData: dep,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(201).json({
      message: "Department saved successfully",
      success: true,
      data: dep,
    });
  } catch (error) {
    console.error("Department Save Error:", error);

    return res.status(500).json({
      message: "Internal Server Error",
      success: false,
      error: error.message,
    });
  }
};

export const updateDepartment = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, doctors = [] } = req.body;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Valid Department ID is required",
      });
    }
    const { hosId } = req.query;

    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }
    const conn = await getConnection(hospital.trimmedName);

    const DepartmentModel = getDepartmentModel(conn);
    const DoctorModel = getDoctorModel(conn);

    const departmentObjectId = new mongoose.Types.ObjectId(id);

    const department = await DepartmentModel.findOne({
      _id: departmentObjectId,
      isDeleted: false,
    });

    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Department not found",
      });
    }

    //  Update Name
    if (name) {
      department.name = name;
    }

    //  Doctor Sync Logic
    if (Array.isArray(doctors)) {
      const newDoctorIds = doctors
        .map((doc) => doc.id) // frontend se id aa raha hai
        .filter((docId) => mongoose.Types.ObjectId.isValid(docId))
        .map((docId) => new mongoose.Types.ObjectId(docId));

      //  Remove department from doctors not in new list
      await DoctorModel.updateMany(
        {
          department: departmentObjectId,
          _id: { $nin: newDoctorIds },
        },
        { $set: { department: null } },
      );

      //  Assign department to selected doctors
      const updateResult = await DoctorModel.updateMany(
        { _id: { $in: newDoctorIds } },
        { $set: { department: departmentObjectId } },
      );

      department.doctors = newDoctorIds;
    }

    await department.save();

    //  Audit Log
    auditLog({
      action: "UPDATE_DEPARTMENT",
      event: "UPDATE",
      module: "DepartmentManagement",
      role: req.user?.type,
      customMessage: `${req.user?.type} "${req.user?.name}" updated department "${department.name}".`,
      name: req.user?.name,
      userId: req.user?.id,
      newData: department,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(200).json({
      success: true,
      message: "Department updated successfully",
      data: department,
    });
  } catch (error) {
    console.error("Department Update Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};
export const removeDepartment = async (req, res) => {
  try {
    const { id } = req.params;

    const { hosId } = req.query;

    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid  hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }
    const conn = await getConnection(hospital.trimmedName);
    const DepartmentModel = getDepartmentModel(conn);
    const DoctorModel = getDoctorModel(conn);
    const department = await DepartmentModel.findById(id);

    if (!department || department.isDeleted) {
      return res.status(404).json({
        success: false,
        message: "Department not found",
      });
    }

    // Unlink doctors
    await DoctorModel.updateMany(
      { department: id },
      { $set: { department: null } },
    );

    department.isDeleted = true;
    await department.save();

    auditLog({
      action: "DELETE_DEPARTMENT",
      event: "DELETE",
      module: "DepartmentManagement",
      role: req.user?.type,
      customMessage: `${req.user?.type} "${req.user?.name}" deleted department "${department.name}".`,
      name: req.user?.name,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(200).json({
      success: true,
      message: "Department deleted successfully",
      data: department,
    });
  } catch (error) {
    console.error("Department Delete Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const addEmpanelment = async (req, res) => {


  const currentEmpanelment = req.body;
  // Tenant connection

  try {


    const { branchId, hosId } = req.query;

    // Validate IDs
    if (
      !branchId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(branchId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const conn = await getConnection(hospital.trimmedName);

    const BranchModel = getBranchModel(conn);
    const EmpanelmentModel = getEmpanelmentModel(conn);

    const branch = await BranchModel.findOne({
      _id: branchId,
      isDeleted: false,
    })

    if (!branch) {

      return res.status(404).json({
        success: false,
        message: "Branch not found",
      });
    }

    if (!currentEmpanelment?.policyName) {

      return res.status(400).json({
        success: false,
        message: "Policy name is required",
      });
    }

    let coverageOptions =
      typeof currentEmpanelment.coverageOptions === "string"
        ? JSON.parse(currentEmpanelment.coverageOptions)
        : currentEmpanelment.coverageOptions || [];

    let allTreatableAreas = [];

    coverageOptions.forEach((option) => {
      if (Array.isArray(option.treatableAreas)) {
        allTreatableAreas.push(...option.treatableAreas);
      }
    });

    // Remove duplicates
    allTreatableAreas = [...new Set(allTreatableAreas)];

    let treatableAreaIdsMap = {};

    if (allTreatableAreas.length) {

      const ids = await updateSuggestions(conn, "speciality", allTreatableAreas);

      // create map value -> id
      allTreatableAreas.forEach((val, index) => {
        treatableAreaIdsMap[val] = ids[index];
      });
    }

    // replace strings with ids inside coverageOptions
    coverageOptions = coverageOptions.map((option) => {
      if (Array.isArray(option.treatableAreas)) {
        option.treatableAreas = option.treatableAreas.map((area) => {

          const key =
            typeof area === "string"
              ? area
              : area?.label;

          return treatableAreaIdsMap[key] || area?.value;
        });
      }
      return option;
    });


    // Create Empanelment Master

    const empanelmentDoc = await EmpanelmentModel.create(
      [
        {
          policyName: currentEmpanelment.policyName.trim(),
          hospital: branch.hospital,
          branch: branch._id,
          typeOfCoverage: currentEmpanelment.typeOfCoverage,
          coverageOptions,
          additionalRemarks: currentEmpanelment.additionalRemarks?.trim(),
          validFrom: currentEmpanelment.validFrom,
          validTill: currentEmpanelment.validTill,

        },
      ],

    );

    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";
    auditLog({
      action: "Empanelment_INSERT",
      event: "ADD",
      module: "EmpanelmentManagement",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" created a new Empanelment "${currentEmpanelment?.policyName}".`,
      name: actorName,
      userId: req.user.id,
      // newData: empanelmentDoc,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(201).json({
      success: true,
      message: "Empanelment created successfully",
      data: empanelmentDoc,
    });
  } catch (error) {

    console.error("Add Empanelment Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};
export const updateEmpanelment = async (req, res) => {

  const empanelmentId = req.params.id;
  const body = req.body;

  try {


    const { hosId } = req.query;

    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid  hospitalId are required",
      });
    }

    if (!empanelmentId) {

      return res.status(400).json({
        success: false,
        message: "Empanelment id is required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }
    const conn = await getConnection(hospital.trimmedName);
    const EmpanelmentModel = await getEmpanelmentModel(conn)

    const existingEmpanelment =
      await EmpanelmentModel.findById(empanelmentId)
    if (!existingEmpanelment) {

      return res.status(404).json({
        success: false,
        message: "Empanelment not found",
      });
    }

    //  Parse coverageOptions if coming from FormData
    let coverageOptions =
      typeof body.coverageOptions === "string"
        ? JSON.parse(body.coverageOptions)
        : body.coverageOptions || [];

    let allTreatableAreas = [];

    coverageOptions.forEach((option) => {
      if (Array.isArray(option.treatableAreas)) {
        allTreatableAreas.push(...option.treatableAreas);
      }
    });

    // Remove duplicates
    allTreatableAreas = [...new Set(allTreatableAreas)];

    let treatableAreaIdsMap = {};

    if (allTreatableAreas.length) {
      const ids = await updateSuggestions(conn, "speciality", allTreatableAreas);

      // create map value -> id
      allTreatableAreas.forEach((val, index) => {
        treatableAreaIdsMap[val] = ids[index];
      });
    }

    // replace string values with ids
    coverageOptions = coverageOptions.map((option) => {
      if (Array.isArray(option.treatableAreas)) {
        option.treatableAreas = option.treatableAreas.map(
          (area) => treatableAreaIdsMap[area] || area
        );
      }
      return option;
    });


    // ============================
    // 1 Update Empanelment Master
    // ============================

    existingEmpanelment.policyName =
      body.policyName || existingEmpanelment.policyName;

    existingEmpanelment.typeOfCoverage =
      body.typeOfCoverage || existingEmpanelment.typeOfCoverage;

    existingEmpanelment.coverageOptions = coverageOptions;

    existingEmpanelment.additionalRemarks =
      body.additionalRemarks

    await existingEmpanelment.save();

    // =============================
    // 2 Sync Doctors Snapshot
    // =============================

    return res.status(200).json({
      success: true,
      message: "Empanelment updated successfully",
      data: existingEmpanelment,
    });
  } catch (error) {

    console.error("Update Empanelment Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const removeEmpanelment = async (req, res) => {

  try {
    const { id } = req.params;
    const { hosId } = req.query;

    if (!id) {

      return res.status(400).json({
        success: false,
        message: "Empanelment ID is required",
      });
    }

    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid  hospitalId are required",
      });
    }


    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }
    const conn = await getConnection(hospital.trimmedName);
    const EmpanelmentModel = await getEmpanelmentModel(conn)


    const empanelment = await EmpanelmentModel.findById(id)

    if (!empanelment || empanelment.isDeleted) {

      return res.status(404).json({
        success: false,
        message: "Empanelment not found",
      });
    }

    // Soft delete empanelment
    empanelment.isDeleted = true;
    await empanelment.save();

    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";
    auditLog({
      action: "DELETE_EMPANELMENT",
      module: "EmpanelmentManagement",
      event: "DELETE",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" deleted empanelment "${empanelment.policyName}".`,
      name: actorName,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(200).json({
      success: true,
      message: "Empanelment removed successfully",
    });
  } catch (error) {

    console.error("Remove Empanelment Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

export const createLabTest = async (req, res, next) => {
  try {
    const {
      // location,
      // testCode,
      // testName,
      // testType,
      // department,
      // serviceGroup,
      // serviceCharge,
      // floor,
      // description,
      categoryApplicability,
      department,
      description,
      floor,
      location,
      packageTests,
      precaution,
      remarks,
      serviceCharge,
      serviceGroup,
      serviceTime,
      source,
      tatReport,
      testCode,
      testName,
      testType,
    } = req.body;


    const { branchId, hosId } = req.query;

    // Validate IDs
    if (
      !branchId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(branchId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const conn = await getConnection(hospital.trimmedName);

    const BranchModel = getBranchModel(conn);
    const LabTestModel = getLabTestModel(conn);

    const branch = await BranchModel.findOne({
      _id: branchId,
      isDeleted: false,
    })

    if (!branch) {

      return res.status(404).json({
        success: false,
        message: "Branch not found",
      });
    }
    // Validate required fields
    if (!location || !testCode || !testName || !department || !serviceCharge) {
      return res.status(400).json({
        success: false,
        message: "Required fields are missing",
      });
    }

    // Validate department ObjectId
    if (!mongoose.Types.ObjectId.isValid(department)) {
      return res.status(400).json({
        success: false,
        message: "Invalid department ID",
      });
    }

    // Check duplicate testCode (soft delete safe)
    const existingTest = await LabTestModel.findOne({
      testCode: testCode.trim(),
      branch: branchId,
      isDeleted: false,
    }).lean();

    if (existingTest) {
      return res.status(409).json({
        success: false,
        message: "Test code already exists",
      });
    }

    // Convert serviceCharge to number
    const numericCharge = Number(serviceCharge);

    if (isNaN(numericCharge)) {
      return res.status(400).json({
        success: false,
        message: "Service charge must be a valid number",
      });
    }

    const serviceGroupIds = await updateSuggestions(conn, "serviceGroup", serviceGroup);
    const serviceGroupId = Array.isArray(serviceGroupIds) ? serviceGroupIds[0] : serviceGroupIds;

    // Create lab test
    const newLabTest = await LabTestModel.create({
      branch: branchId,
      location,
      testCode,
      testName,
      testType,
      department,
      serviceGroup: serviceGroupId,
      serviceCharge: numericCharge,
      floor,
      description,
      categoryApplicability,
      packageTests,
      precaution,
      remarks,
      serviceTime,
      source,
      tatReport,
    });

    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";

    auditLog({
      action: "Lab_Test_INSERT",
      event: "ADD",
      module: "Lab Test",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" created a new Lab Test "${newLabTest?.testName}".`,
      name: actorName,
      userId: req.user.id,
      newData: newLabTest,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(201).json({
      success: true,
      message: "Lab test created successfully",
      data: newLabTest,
    });
  } catch (error) {
    next(error);
    console.error("Create Lab Test Error:", error);
  }
};

export const updateLabTest = async (req, res, next) => {
  try {
    const { id } = req.params; // lab test id
    const { hosId } = req.query;

    const {
      categoryApplicability,
      department,
      description,
      floor,
      location,
      packageTests,
      precaution,
      remarks,
      serviceCharge,
      serviceGroup,
      serviceTime,
      source,
      tatReport,
      testCode,
      testName,
      testType,
    } = req.body;

    //  id check
    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Lab test id is required",
      });
    }
    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const LabTestModel = await getLabTestModel(conn)
    const labTest = await LabTestModel.findOne({
      _id: id,
      isDeleted: false,
    });

    if (!labTest) {
      return res.status(404).json({
        success: false,
        message: "Lab test not found",
      });
    }

    //  department validation (if provided)
    if (department && !mongoose.Types.ObjectId.isValid(department)) {
      return res.status(400).json({
        success: false,
        message: "Invalid department ID",
      });
    }

    //  duplicate testCode check (ignore self)
    if (testCode) {
      const existingTest = await LabTestModel.findOne({
        testCode: testCode.trim(),
        _id: { $ne: id },
        isDeleted: false,
      });

      if (existingTest) {
        return res.status(409).json({
          success: false,
          message: "Test code already exists",
        });
      }
    }

    //  serviceCharge conversion (if provided)
    let numericCharge;
    if (serviceCharge !== undefined) {
      numericCharge = Number(serviceCharge);

      if (isNaN(numericCharge)) {
        return res.status(400).json({
          success: false,
          message: "Service charge must be a valid number",
        });
      }
    }

    //  build update object (only provided fields update honge)
    const updateData = {
      ...(location && { location }),
      ...(testCode && { testCode }),
      ...(testName && { testName }),
      ...(testType && { testType }),
      ...(department && { department }),
      ...(serviceGroup && { serviceGroup }),
      ...(floor && { floor }),
      ...(description && { description }),
      ...(categoryApplicability && { categoryApplicability }),
      ...(packageTests && { packageTests }),
      ...(precaution && { precaution }),
      ...(remarks && { remarks }),
      ...(serviceTime && { serviceTime }),
      ...(source && { source }),
      ...(tatReport && { tatReport }),
    };

    if (numericCharge !== undefined) {
      updateData.serviceCharge = numericCharge;
    }


    // update suggestions + get ids
    if (updateData.serviceGroup) {
      const serviceGroupIds = await updateSuggestions(
        conn,
        "serviceGroup",
        updateData.serviceGroup
      );

      updateData.serviceGroup = Array.isArray(serviceGroupIds)
        ? serviceGroupIds[0]
        : serviceGroupIds;
    }


    // update
    const updatedLabTest = await LabTestModel.findByIdAndUpdate(
      id,
      updateData,
      { new: true }
    );

    return res.status(200).json({
      success: true,
      message: "Lab test updated successfully",
      data: updatedLabTest,
    });
  } catch (error) {
    console.error("Update Lab Test Error:", error);
    next(error);
  }
};
export const removeLabTest = async (req, res) => {
  try {
    const { id } = req.params;
    const { hosId } = req.query
    //  id check
    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Lab test id is required",
      });
    }
    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const LabTestModel = await getLabTestModel(conn)
    // Find lab test
    const labTest = await LabTestModel.findOne({
      _id: id,
      isDeleted: false,
    });

    if (!labTest) {
      return res.status(404).json({
        success: false,
        message: "Lab test not found or already deleted",
      });
    }

    // Soft delete
    labTest.isDeleted = true;
    await labTest.save();

    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";
    auditLog({
      action: "DELETE_LAB_TEST",
      module: "LAB_TEST",
      event: "DELETE",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" deleted a lab test "${labTest?.testName}".`,
      name: actorName,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });
    return res.status(200).json({
      success: true,
      message: "Lab test deleted successfully",
    });
  } catch (error) {
    console.error("Delete Lab Test Error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};
export const createIPDAndDayCare = async (req, res, next) => {
  try {
    const { noOfBeds, charges, location, category, serviceType, department } =
      req.body;

    const { branchId, hosId, type } = req.query;

    // Validate IDs
    if (
      !branchId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(branchId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const conn = await getConnection(hospital.trimmedName);
    const IPDAndDayCareModel = getIPDAndDayCareModel(conn);

    // Validate required fields
    if (!noOfBeds || !charges || !location || !category || !department) {
      return res.status(400).json({
        success: false,
        message: "Required fields are missing",
      });
    }

    // Validate department ObjectId
    if (!mongoose.Types.ObjectId.isValid(department)) {
      return res.status(400).json({
        success: false,
        message: "Invalid department ID",
      });
    }

    // Convert numeric values
    const bedsNumber = Number(noOfBeds);
    const chargesNumber = Number(charges);

    if (isNaN(bedsNumber) || isNaN(chargesNumber)) {
      return res.status(400).json({
        success: false,
        message: "Beds and charges must be valid numbers",
      });
    }

    const categoryValue = (() => {
      if (!category) return "";
      if (typeof category === "object") {
        return (category.value || category.label || category._id || category.name || "").toString();
      }
      return String(category).trim();
    })();

    let categoryId = null;

    if (categoryValue) {
      const ids = await updateSuggestions(conn, "bedCategory", categoryValue);
      categoryId = ids[0]; // single value
    }

    const newIPD = await IPDAndDayCareModel.create({
      type,
      branch: branchId,
      noOfBeds: bedsNumber,
      charges: chargesNumber,
      location: location.trim(),
      category: categoryId,
      serviceType,
      department,
    });

    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";

    auditLog({
      action: "IPD_INSERT",
      event: "ADD",
      module: "IPD",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" created a new IPD "${newIPD?.type}".`,
      name: actorName,
      userId: req.user.id,
      newData: newIPD,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(201).json({
      success: true,
      message: "IPD created successfully",
      data: newIPD,
    });
  } catch (error) {
    console.error("Create IPD Error:", error);
    next(error);
    // return res.status(500).json({
    //   success: false,
    //   message: "Internal server error",
    //   error: error.message,
    // });
  }
};
export const updateIPDAndDayCare = async (req, res, next) => {
  try {
    const { id } = req.params; // IPD record id
    const { noOfBeds, charges, location, category, serviceType, department } =
      req.body;

    const { hosId, type } = req.query

    //  id & type check
    if (!id || !type) {
      return res.status(400).json({
        success: false,
        message: "IPD id and type is required",
      });
    }
    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const IPDAndDayCareModel = await getIPDAndDayCareModel(conn)



    //  find existing record
    const existingIPD = await IPDAndDayCareModel.findOne({
      _id: id,
      isDeleted: false,
    });

    if (!existingIPD) {
      return res.status(404).json({
        success: false,
        message: "IPD record not found",
      });
    }

    //  required fields validation
    if (!noOfBeds || !charges || !location || !category || !department) {
      return res.status(400).json({
        success: false,
        message: "Required fields are missing",
      });
    }

    //  validate department ObjectId
    if (!mongoose.Types.ObjectId.isValid(department)) {
      return res.status(400).json({
        success: false,
        message: "Invalid department ID",
      });
    }

    //  convert numbers
    const bedsNumber = Number(noOfBeds);
    const chargesNumber = Number(charges);

    if (isNaN(bedsNumber) || isNaN(chargesNumber)) {
      return res.status(400).json({
        success: false,
        message: "Beds and charges must be valid numbers",
      });
    }

    const categoryValue = (() => {
      if (!category) return "";
      if (typeof category === "object") {
        return (category.value || category.label || category._id || category.name || "").toString();
      }
      return String(category).trim();
    })();

    let categoryId = undefined;

    if (categoryValue) {
      const ids = await updateSuggestions(conn, "bedCategory", categoryValue);
      categoryId = ids[0]; // single value
    }

    const updateData = {
      type,
      noOfBeds: bedsNumber,
      charges: chargesNumber,
      location: location.trim(),
      ...(categoryId && { category: categoryId }),
      serviceType,
      department,
    };

    // update
    const updatedIPD = await IPDAndDayCareModel.findByIdAndUpdate(
      id,
      updateData,
      { new: true }
    );

    return res.status(200).json({
      success: true,
      message: "IPD updated successfully",
      data: updatedIPD,
    });
  } catch (error) {
    console.error("Update IPD Error:", error);
    next(error);
  }
};
export const removeIPDAndDayCare = async (req, res) => {
  try {
    const { id } = req.params;
    const { hosId, type } = req.query


    if (!id || !type) {
      return res.status(400).json({
        success: false,
        message: "ID and type are required",
      });
    }
    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const IPDAndDayCareModel = await getIPDAndDayCareModel(conn)



    if (!["ipd", "dayCare"].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "Invalid type. Must be 'ipd' or 'dayCare'",
      });
    }

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid ID",
      });
    }

    const record = await IPDAndDayCareModel.findOne({
      _id: id,
      type,
      isDeleted: false,
    });

    if (!record) {
      return res.status(404).json({
        success: false,
        message: `${type} record not found or already deleted`,
      });
    }

    await IPDAndDayCareModel.findByIdAndUpdate(id, {
      $set: { isDeleted: true },
    });
    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";
    auditLog({
      action: "DELETE_IPD",
      module: "IPDManagement",
      event: "DELETE",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" deleted IPD "${record?.type}".`,
      name: actorName,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(200).json({
      success: true,
      message: `${type} deleted successfully`,
    });
  } catch (error) {
    console.error("Delete IPD/DayCare Error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

export const createProcedure = async (req, res, next) => {


  try {
    const {
      name,
      description,
      department,
      duration,
      category,
      doctorName,
      empanelmentType,
      ratesCharges,
      coordinatorName,
    } = req.body;

    const { branchId, hosId } = req.query;

    // Validate IDs
    if (
      !branchId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(branchId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const conn = await getConnection(hospital.trimmedName);

    const BranchModel = getBranchModel(conn);
    const ProcedureModel = getProcedureModel(conn);

    const branch = await BranchModel.findOne({
      _id: branchId,
      isDeleted: false,
    })

    if (!branch) {

      return res.status(404).json({
        success: false,
        message: "Branch not found",
      });
    }
    // Required field validation
    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Procedure name is required.",
      });
    }

    if (!department) {
      return res.status(400).json({
        success: false,
        message: "Department is required.",
      });
    }

    if (!category) {
      return res.status(400).json({
        success: false,
        message: "Category is required.",
      });
    }

    if (!ratesCharges || isNaN(ratesCharges)) {
      return res.status(400).json({
        success: false,
        message: "Valid rates/charges are required.",
      });
    }

    if (!doctorName || doctorName.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one doctor must be selected.",
      });
    }

    // Duplicate check
    const existingProcedure = await ProcedureModel.findOne({
      name: name.trim(),
      department,
      isDeleted: false,
    });

    if (existingProcedure) {
      return res.status(409).json({
        success: false,
        message: "Procedure with this name already exists in this department.",
      });
    }

    // get suggestion ids
    const categoryIds = await updateSuggestions(conn, "procedureCategory", category);
    const empanelmentTypeIds = await updateSuggestions(
      "empanelmentType",
      empanelmentType
    );

    const newProcedure = new ProcedureModel({
      branch: branchId,
      name: name.trim(),
      description: description?.trim(),
      department,
      duration,
      category: categoryIds[0], // single value
      ratesCharges: Number(ratesCharges),
      doctorIds: doctorName.map((doc) => doc.id),
      coordinatorIds: coordinatorName?.map((doc) => doc.id) || [],
      empanelmentType: empanelmentTypeIds,
    });

    const savedProcedure = await newProcedure.save();

    const populatedProcedure = await savedProcedure.populate("doctorIds");
    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";

    auditLog({
      action: "Procedure_INSERT",
      event: "ADD",
      module: "Procedure",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" created a new Procedure "${populatedProcedure?.name}".`,
      name: actorName,
      userId: req.user.id,
      newData: savedProcedure,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });
    return res.status(201).json({
      success: true,
      message: "Procedure created successfully.",
      data: populatedProcedure,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    //console.log(error);

    return res.status(500).json({
      success: false,
      message: "Internal server error while creating procedure.",
    });
  }
};

export const updateProcedure = async (req, res, next) => {
  try {
    const procedureId = req.params.id;
    const { hosId } = req.query;
    const {
      name,
      description,
      department,
      duration,
      category,
      doctorName,
      empanelmentType,
      ratesCharges,
      coordinatorName,
    } = req.body;


    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    //  id check
    if (!procedureId) {
      return res.status(400).json({
        success: false,
        message: "Procedure id is required",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const ProcedureModel = await getProcedureModel(conn)

    //  existing procedure
    const procedure = await ProcedureModel.findOne({
      _id: procedureId,
      isDeleted: false,
    });

    if (!procedure) {
      return res.status(404).json({
        success: false,
        message: "Procedure not found",
      });
    }

    //  validations (same as create)
    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Procedure name is required.",
      });
    }

    if (!department) {
      return res.status(400).json({
        success: false,
        message: "Department is required.",
      });
    }

    if (!category) {
      return res.status(400).json({
        success: false,
        message: "Category is required.",
      });
    }

    if (!ratesCharges || isNaN(ratesCharges)) {
      return res.status(400).json({
        success: false,
        message: "Valid rates/charges are required.",
      });
    }

    if (!doctorName || doctorName.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one doctor must be selected.",
      });
    }

    //  duplicate check (IMPORTANT — self exclude)
    const duplicate = await ProcedureModel.findOne({
      name: name.trim(),
      department,
      _id: { $ne: procedureId },
      isDeleted: false,
    });

    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: "Procedure with this name already exists in this department.",
      });
    }


    // get suggestion ids
    const categoryIds = await updateSuggestions(conn, "procedureCategory", category);
    const empanelmentTypeIds = await updateSuggestions(
      conn,
      "empanelmentType",
      empanelmentType
    );

    // update fields
    procedure.name = name.trim();
    procedure.description = description?.trim();
    procedure.department = department;
    procedure.duration = duration;
    procedure.category = categoryIds[0]; // single value
    procedure.ratesCharges = Number(ratesCharges);
    procedure.doctorIds = doctorName.map((doc) => doc.id || doc?._id);
    procedure.coordinatorIds = coordinatorName?.map((doc) => doc.id) || [];
    procedure.empanelmentType = empanelmentTypeIds || []; // array

    const savedProcedure = await procedure.save();

    const populatedProcedure = await savedProcedure.populate("doctorIds");

    return res.status(200).json({
      success: true,
      message: "Procedure updated successfully.",
      data: populatedProcedure,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Internal server error while updating procedure.",
    });
  }
};
export const removeProcedure = async (req, res) => {
  try {
    const { id } = req.params;
    const { hosId } = req.query;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid Procedure ID",
      });
    }



    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }
    const conn = await getConnection(hospital.trimmedName);
    const ProcedureModel = await getProcedureModel(conn)

    const procedure = await ProcedureModel.findOne({
      _id: id,
      isDeleted: false,
    });

    if (!procedure) {
      return res.status(404).json({
        success: false,
        message: "Procedure not found or already deleted",
      });
    }

    // Soft delete
    await ProcedureModel.findByIdAndUpdate(id, {
      $set: { isDeleted: true },
    });
    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";
    auditLog({
      action: "DELETE_PROCEDURE",
      module: "ProcedureManagement",
      event: "DELETE",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" deleted procedure "${procedure.name}".`,
      name: actorName,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(200).json({
      success: true,
      message: "Procedure deleted successfully",
    });
  } catch (error) {
    console.error("Delete Procedure Error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error while deleting procedure.",
    });
  }
};

export const createIncharge = async (req, res) => {
  try {
    const {
      name,
      extensionNo,
      contactNo,
      department,
      timeSlot,
      serviceType,
      id,
    } = req.body;

    const { branchId, hosId } = req.query;

    // Validate IDs
    if (
      !branchId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(branchId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const conn = await getConnection(hospital?.trimmedName);
    const InchargeModel = await getInchargeModel(conn)
    // Required validations
    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Name is required",
      });
    }

    if (!contactNo) {
      return res.status(400).json({
        success: false,
        message: "Contact number is required",
      });
    }

    if (!department) {
      return res.status(400).json({
        success: false,
        message: "Department is required",
      });
    }

    if (!serviceType) {
      return res.status(400).json({
        success: false,
        message: "Service type is required",
      });
    }

    // Duplicate check (same branch + same name)
    const existing = await InchargeModel.findOne({
      name: name.trim(),
      branch: branchId,
      isDeleted: false,
    });

    if (existing) {
      return res.status(409).json({
        success: false,
        message: "Incharge with this name already exists in this branch",
      });
    }

    const serviceTypeIds = await updateSuggestions(conn, "serviceType", serviceType);
    const departmentIds = await updateSuggestions(conn, "department", department);

    const newIncharge = new InchargeModel({
      branch: branchId,
      name: name.trim(),
      extensionNo,
      contactNo,
      department: departmentIds[0], // single value
      timeSlot,
      serviceType: serviceTypeIds[0], // single value
      customId: id,
    });

    await newIncharge.save();

    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";

    auditLog({
      action: "Incharge_INSERT",
      event: "ADD",
      module: "Incharge",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" created a new Incharge "${newIncharge?.name}".`,
      name: actorName,
      userId: req.user.id,
      newData: newIncharge,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(201).json({
      success: true,
      message: "Incharge created successfully",
      data: newIncharge,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Internal server error while creating incharge",
    });
  }
};
export const updateIncharge = async (req, res) => {
  try {
    const inchargeId = req.params.id; // update id

    const {
      name,
      extensionNo,
      contactNo,
      department,
      timeSlot,
      serviceType,
      id,
    } = req.body;

    const { hosId } = req.query
    //  id check
    if (!inchargeId) {
      return res.status(400).json({
        success: false,
        message: "Lab test id is required",
      });
    }
    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const InchargeModel = await getInchargeModel(conn)
    //  Check incharge exists
    const existingIncharge = await InchargeModel.findOne({
      _id: inchargeId,
      isDeleted: false,
    });

    if (!existingIncharge) {
      return res.status(404).json({
        success: false,
        message: "Incharge not found",
      });
    }

    //  Required validations
    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Name is required",
      });
    }

    if (!contactNo) {
      return res.status(400).json({
        success: false,
        message: "Contact number is required",
      });
    }

    if (!department) {
      return res.status(400).json({
        success: false,
        message: "Department is required",
      });
    }

    if (!serviceType) {
      return res.status(400).json({
        success: false,
        message: "Service type is required",
      });
    }

    const serviceTypeIds = await updateSuggestions(conn, "serviceType", serviceType);
    const departmentIds = await updateSuggestions(conn, "department", department);

    //  Update
    const updatedIncharge = await InchargeModel.findByIdAndUpdate(
      inchargeId,
      {
        name: name.trim(),
        extensionNo,
        contactNo,
        department: departmentIds[0], // single value
        timeSlot,
        serviceType: serviceTypeIds[0], // single value
        customId: id,
      },
      { new: true },
    );

    return res.status(200).json({
      success: true,
      message: "Incharge updated successfully",
      data: updatedIncharge,
    });
  } catch (error) {
    //console.log("Error", error);

    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Internal server error while updating incharge",
    });
  }
};
export const removeIncharge = async (req, res) => {
  try {
    const { id } = req.params;
    const { hosId } = req.query;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid or Missing  Incharge ID",
      });
    }

    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid HospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }
    const conn = await getConnection(hospital.trimmedName);
    const InchargeModel = await getInchargeModel(conn)
    const incharge = await InchargeModel.findOneAndUpdate(
      { _id: id, isDeleted: false },
      { $set: { isDeleted: true } },
      { new: true },
    );

    if (!incharge) {
      return res.status(404).json({
        success: false,
        message: "Incharge not found",
      });
    }

    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";
    auditLog({
      action: "DELETE_Incharge",
      module: "Incharge",
      event: "DELETE",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" deleted Incharge "${incharge?.name}".`,
      name: actorName,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });
    return res.status(200).json({
      success: true,
      message: "Incharge deleted successfully",
    });
  } catch (error) {
    console.error("Delete Incharge Error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

export const createCodeAnnouncement = async (req, res) => {
  try {

    const {
      name,
      color,
      description,
      concernedPerson,
      staff,
      shortCode,
      timeAvailability,
      enabled,
      id,
    } = req.body;


    const { branchId, hosId } = req.query;

    // Validate IDs
    if (
      !branchId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(branchId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const conn = await getConnection(hospital?.trimmedName);
    const CodeAnnouncementModel = await getCodeAnnoucementModel(conn)
    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Name is required",
      });
    }

    if (!color) {
      return res.status(400).json({
        success: false,
        message: "Color is required",
      });
    }

    if (!concernedPerson || !concernedPerson.trim()) {
      return res.status(400).json({
        success: false,
        message: "Concerned person is required",
      });
    }

    if (!shortCode || !shortCode.trim()) {
      return res.status(400).json({
        success: false,
        message: "Short code is required",
      });
    }

    // ============================
    // Duplicate ShortCode Check
    // ============================

    const duplicate = await CodeAnnouncementModel.findOne({
      branch: branchId,
      shortCode: shortCode.trim(),
      isDeleted: false,
    });

    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: "Short code already exists in this branch",
      });
    }

    // ============================
    // Format Staff Object
    // ============================

    const formattedStaff =
      staff?.map((s) => ({
        staffId: s.id?.toString(),
        name: s.name,
        shift: s.shift,
        contactNo: s.contactNo,
      })) || [];

    // ============================
    // Create Record
    // ============================

    const newCode = new CodeAnnouncementModel({
      branch: branchId,
      hospital: hosId,
      name: name.trim(),
      color,
      description: description?.trim(),
      concernedPerson: concernedPerson.trim(),
      staff: formattedStaff,
      shortCode: shortCode.trim(),
      timeAvailability,
      enabled: enabled ?? true,
      customId: id,
    });

    await newCode.save();

    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";

    auditLog({
      action: "Code_Announcement_INSERT",
      event: "ADD",
      module: "Code announcement",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" created a new Code announcement "${newCode?.name}".`,
      name: actorName,
      userId: req.user.id,
      newData: newCode,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });

    return res.status(201).json({
      success: true,
      message: "Code announcement created successfully",
      data: newCode,
    });
  } catch (error) {
    //console.log("ERROR", error);

    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Internal server error while creating code announcement",
    });
  }
};

export const createCodeAlert = async (req, res) => {
  try {
    const {

      depertmentId,
      doctorId,
      code_id,
      floor,
      room,
      bed,
      description,
    } = req.body;


    if (!code_id) {
      return res.status(400).json({
        success: false,
        message: "Code ID (code_id) is required",
      });
    }
    const { hosId, branchId } = req.query;
    //console.log(req.body);


    // Validate IDs
    if (
      !branchId ||
      !hosId ||
      !mongoose.Types.ObjectId.isValid(branchId) ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid branchId and hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    //  Multi-tenant connection
    const conn = await getConnection(hospital.trimmedName);

    const CodeAlertsModel = await getCodeAlertModel(conn)
    const AdminAgentModel = await getAdminAgentModel(conn)
    const DepartmentModel = await getDepartmentModel(conn)
    const DoctorModel = await getDoctorModel(conn)
    const BranchModel = await getBranchModel(conn)
    const CodeAnnouncementModel = await getCodeAnnoucementModel(conn)

    const pop = (path, model) => ({ path, model });


    const newAlert = new CodeAlertsModel({
      AgentId: req.user.id,
      HospitalId: { hospitalId: hospital?._id, name: hospital?.name },
      BranchId: branchId,
      depertmentId,
      doctorId,
      code_id,
      floor,
      room,
      bed,
      description,
      status: true,
    });

    await newAlert.save();



    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";

    auditLog({
      action: "Code_Alert_INSERT",
      event: "ADD",
      module: "Code Alert",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" triggered a new Code Alert with ID "${code_id}".`,
      name: actorName,
      userId: req.user.id,
      newData: newAlert,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });


    return res.status(201).json({
      success: true,
      message: "Code alert triggered successfully",
      data: newAlert,
    });
  } catch (error) {
    console.error("Create Code Alert Error:", error);
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Internal server error while creating code alert",
    });
  }
};


export const getCreatedCodeAlerts = async (req, res) => {
  try {
    const user = req.user;
    const userRole = user?.type?.toLowerCase();
    const { hospitalId, branchId } = req.query
    //console.log(req.query);

    //  Validate hospitalId
    if (!hospitalId || !mongoose.isValidObjectId(hospitalId)) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id is required",
      });
    }

    //  Get hospital
    const hospital = await HospitalModel.findById(hospitalId)
      .select("trimmedName")
      .lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    //  Multi-tenant connection
    const conn = await getConnection(hospital.trimmedName);

    const CodeAlertsModel = await getCodeAlertModel(conn)
    const BranchModel = await getBranchModel(conn)
    const AdminAgentModel = await getAdminAgentModel(conn)
    const DepartmentModel = await getDepartmentModel(conn)
    const DoctorModel = await getDoctorModel(conn)
    const CodeAnnouncementModel = await getCodeAnnoucementModel(conn)
    const pop = (path, model) => ({ path, model });


    let filter = {
      status: true, // only active alerts
      "HospitalId.hospitalId": hospital?._id,
      AgentId: { $ne: null },
      code_id: { $ne: null }
    };

    // Superadmin → fetch all alerts
    if (userRole === "superadmin" || userRole === "admin" || userRole === "supermanager") {
      // no additional filter
    } else {
      // Other users → only their branch alert

      if (!branchId || !mongoose.isValidObjectId(branchId)) {
        return res.status(400).json({
          success: false,
          message: "Valid branch Id is required",
        });
      }

      const BranchModel = await getBranchModel(conn)
      const branch = await BranchModel.findOne({
        _id: branchId,
        isDeleted: false,
      }).lean();

      if (!branch) {
        return res.status(404).json({
          success: false,
          message: "branch not found",
        });
      }
      filter["BranchId"] = new mongoose.Types.ObjectId(branchId);
    }


    const alerts = await CodeAlertsModel.find(filter)
      .populate(pop("BranchId", BranchModel))
      .populate(pop("AgentId", AdminAgentModel))
      .populate(pop("depertmentId", DepartmentModel))
      .populate(pop("doctorId", DoctorModel))
      .populate(pop("code_id", CodeAnnouncementModel))
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      message: "Code alerts fetched successfully",
      data: alerts,
    });
  } catch (error) {
    console.error("Get Code Alerts Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error while fetching code alerts",
    });
  }
};

export const toggleCodeAlertStatus = async (req, res) => {
  try {
    const { id } = req.params;


    const { hosId } = req.query
    //  id check
    if (!id || !mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Code Alert id is required",
      });
    }
    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const CodeAlertsModel = await getCodeAlertModel(conn)

    const alert = await CodeAlertsModel.findById(id);

    if (!alert) {
      return res.status(404).json({
        success: false,
        message: "Alert not found"
      });
    }

    // Toggle status
    // //console.log("alert", alert);

    alert.status = !alert.status;
    await alert.save();

    // //console.log("alert", alert);
    return res.json({
      success: true,
      message: `Alert ${alert.status ? "Activated" : "Deactivated"} successfully`,
      data: alert
    });

  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
};

export const updateCodeAnnouncement = async (req, res) => {
  try {

    const {
      name,
      color,
      description,
      concernedPerson,
      staff,
      shortCode,
      timeAvailability,
      enabled,
    } = req.body;

    const codeId = req.params.id;

    const { hosId } = req.query
    //  id check
    if (!codeId || !mongoose.isValidObjectId(codeId)) {
      return res.status(400).json({
        success: false,
        message: "Code Alert id is required",
      });
    }
    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const CodeAnnouncementModel = await getCodeAnnoucementModel(conn)

    // ============================
    // Find existing record
    // ============================

    const existingCode = await CodeAnnouncementModel.findOne({
      _id: codeId,
      isDeleted: false,
    });

    if (!existingCode) {
      return res.status(404).json({
        success: false,
        message: "Code announcement not found",
      });
    }

    // ============================
    // Required Field Validation
    // ============================

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Name is required",
      });
    }

    if (!color) {
      return res.status(400).json({
        success: false,
        message: "Color is required",
      });
    }

    if (!concernedPerson || !concernedPerson.trim()) {
      return res.status(400).json({
        success: false,
        message: "Concerned person is required",
      });
    }

    if (!shortCode || !shortCode.trim()) {
      return res.status(400).json({
        success: false,
        message: "Short code is required",
      });
    }

    // ============================
    // Format Staff
    // ============================

    const formattedStaff =
      staff?.map((s) => ({
        staffId: s.id?.toString(),
        name: s.name,
        shift: s.shift,
        contactNo: s.contactNo,
      })) || [];

    // ============================
    // Update fields
    // ============================

    existingCode.name = name.trim();
    existingCode.color = color;
    existingCode.description = description?.trim();
    existingCode.concernedPerson = concernedPerson.trim();
    existingCode.staff = formattedStaff;
    existingCode.shortCode = shortCode.trim();
    existingCode.timeAvailability = timeAvailability;
    existingCode.enabled = enabled ?? existingCode.enabled;

    await existingCode.save();

    return res.status(200).json({
      success: true,
      message: "Code announcement updated successfully",
      data: existingCode,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Internal server error while updating code announcement",
    });
  }
};
export const removeCodeAnnouncement = async (req, res) => {
  try {
    const codeId = req.params.id;

    const { hosId } = req.query
    //  id check
    if (!codeId || !mongoose.isValidObjectId(codeId)) {
      return res.status(400).json({
        success: false,
        message: "Code Alert id is required",
      });
    }
    // Validate IDs
    if (
      !hosId ||
      !mongoose.Types.ObjectId.isValid(hosId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid hospitalId are required",
      });
    }

    // Validate hospital (master DB)
    const hospital = await HospitalModel.findOne({
      _id: hosId,
      isDeleted: false,
    }).lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }


    const conn = await getConnection(hospital.trimmedName);
    const CodeAnnouncementModel = await getCodeAnnoucementModel(conn)

    const code = await CodeAnnouncementModel.findOneAndUpdate(
      { _id: codeId, isDeleted: false },
      { $set: { isDeleted: true } },
      { new: true },
    );

    if (!code) {
      return res.status(404).json({
        success: false,
        message: "Code announcement not found or already deleted",
      });
    }
    const actorRole = req.user?.type || "Unknown";
    const actorName = req.user?.name || "Unknown User";
    auditLog({
      action: "DELETE_CODE_ANNOUNCEMENT",
      module: "CodeAnnouncementManagement",
      event: "DELETE",
      role: actorRole,
      customMessage: `${actorRole} "${actorName}" deleted code announcement "${code.name}".`,
      name: actorName,
      userId: req.user?.id,
      ip: req.userIp,
      userAgent: req.headers["user-agent"],
    });
    return res.status(200).json({
      success: true,
      message: "Code announcement deleted successfully",
    });
  } catch (error) {
    console.error("Delete Code Announcement Error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error while deleting code announcement",
    });
  }
};

export const getBranchesByHospital = async (req, res, next) => {
  try {
    const { hospitalId } = req.query;
    //console.log("req.wuery", req.query);

    const user = req.user;
    if (!hospitalId || !mongoose.isValidObjectId(hospitalId)) {
      return res.status(400).json({
        success: false,
        message: "Hospital Id is Required",

      })
    }
    const hospital = await HospitalModel.findById(hospitalId).select("trimmedName").lean()

    if (!hospital) {
      return res.status(400).json({
        success: false,
        message: "Hospital Not Found",
      })
    }

    const conn = await getConnection(hospital?.trimmedName)

    const BranchModel = await getBranchModel(conn)
    const branches = await BranchModel.find({
      isDeleted: false,
    })
      .lean();

    return res.status(200).json({
      success: true,
      count: branches.length,
      data: branches,
    });
  } catch (error) {
    console.error("Get Branches By Hospital Error:", error);
    next(error);
  }
};

// * Fetches all hospital names from the database.
// * Returns an array of hospital names.
export const getHospitalsNames = async (req, res) => {
  try {
    const dataFromDb = await HospitalModel.find({ isDeleted: { $ne: true } })
      .select("name")
      .lean();
    const hospitalNames = dataFromDb?.map((item) => item.name) || [];
    res.json({
      message: "Hospitals names successfully fetched",
      data: hospitalNames,
      success: true,
    });
  } catch (error) {
    //console.log("error in fetching data", error);
    res.json({ message: "Error occurred while fetching", success: false });
  }
};

// * Fetches a single hospital by its name (from req.params).
// * Returns the hospital document if found, or an error if not found.
export const getHospitalByName = async (req, res) => {
  const { hospitalName } = req.params;
  if (!hospitalName)
    return res.json({ message: "empty request", success: false });
  try {
    const dataFromDb = await HospitalModel.findOne({
      name: hospitalName,
      isDeleted: { $ne: true },
    }).lean();
    if (!dataFromDb) {
      return res.json({
        message: "No hospital found with this name",
        success: false,
      });
    }
    res.json({
      message: "Hospital successfully fetched",
      data: dataFromDb,
      success: true,
    });
  } catch (error) {
    //console.log("error in fetching data", error);
    res.json({ message: "Error occurred while fetching", success: false });
  }
};

export const getAllHospitals = async (req, res) => {
  try {
    const user = req.user;
    let hospitals = [];

    const userType = user?.type

    // SUPERADMIN → all hospitals
    if (userType === "superadmin") {
      hospitals = await HospitalModel.find({ isDeleted: { $ne: true } })
        .select("-__v")
        .sort({ createdAt: -1 })
        .lean();
    }

    // ADMIN / MANAGER / TL → assigned hospitals
    else if (["admin", "supermanager", "teamleader"].includes(userType)) {
      const profile = await AdminAndAgentModel.findOne({
        _id: user.id,
        isDeleted: false,
      }).lean();

      if (!profile) {
        return res.status(404).json({
          success: false,
          message: "Profile not found",
        });
      }

      const hospitalIds = profile.hospitals?.map((hs) => hs?.hospitalId) || [];

      hospitals = await HospitalModel.find({
        _id: { $in: hospitalIds },
        isDeleted: false,
      })
        .select("-__v")
        .sort({ createdAt: -1 })
        .lean();
    }

    //Unauthorized
    else {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Hospitals fetched successfully",
      data: hospitals,
      branchCount: 0,
    });
  } catch (error) {
    console.error("getAllHospitals error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

// * Fetches all hospitals with basic info (ID, trimmedName, name, city).
// * Returns an array of hospital objects.
export const hospitalsWithBasicInfo = async (req, res) => {
  try {
    const dataFromDbWithProjection = await HospitalModel.find({
      isDeleted: { $ne: true },
    })
      .select({
        _id: 0,
        ID: 1,
        trimmedName: 1,
        name: 1,
        city: 1,
        contactNumbers: 1,
        accondDetails: 1,
        managementDetails: 1,
        corporateAddress: 1,
        hospitalCode: 1,
      })
      .lean();
    res.json({
      message: "Hospitals basic info successfully fetched",
      data: dataFromDbWithProjection || [],
      success: true,
    });
  } catch (error) {
    console.error("Error in fetching data:", error);
    res.json({ message: "Error occurred while fetching", success: false });
  }
};

// * get branch doctors and departments by hospitalTimmed Name and branchId
export const getDoctorsAndDepartmentsNames = async (req, res) => {
  const { hospitalName, branchId } = req.params;
  if (!hospitalName || !branchId) {
    return res.status(400).json({
      message: "Hospital name and branch ID are required",
      success: false,
    });
  }
  const trimmedName = hospitalName.trim().toLowerCase().replace(/\s+/g, "");
  try {
    const result = await mongo.findDoctorsAndDepartmentsByBranch(
      trimmedName,
      branchId,
      "hospitals",
      process.env.database,
    );
    const responseObject = {
      message: "Doctors and departments fetched successfully",
      success: true,
      data: result,
    };
    res.json(responseObject);
  } catch (error) {
    console.error("Error fetching doctors and departments:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

// * Updates an existing branch in a hospital by hospitalId (from req.params).
// * Expects updated branch data in req.body.
// ! Returns error if hospitalId or branch data is missing.
export const updateBranchInHospital = async (req, res) => {
  const { hospitalId } = req.params;
  if (!hospitalId)
    return res.status(400).json({
      message: "Hospital ID is required",
      success: false,
    });
  const newBranch = req.body;
  // const isBranchValid = validateBranch(newBranch);

  if (!newBranch || Object.keys(newBranch).length === 0) {
    return res
      .status(400)
      .json({ error: "Branch data is required in the request body." });
  }

  if (!newBranch?.name) {
    return res
      .status(400)
      .json({ error: "Branch name is required in the request body." });
  }

  try {
    const result = await mongo.updateBranchInHospital(
      process.env.database,
      "hospitals",
      hospitalId,
      newBranch,
    );
    res.status(result.status).json(result);
  } catch (error) {
    console.error("Error adding branch:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

// * Fetches a branch by hospitalId and branchId (from req.params).
// * Returns the branch object if found, or an error if not found.
export const getBranchById = async (req, res) => {
  const { hospitalId, branchId } = req.params;
  if (!hospitalId || !branchId) {
    return res.status(400).json({
      message: "Hospital ID and Branch ID are required",
      success: false,
    });
  }
  try {
    const result = await mongo.findBranchById(
      hospitalId,
      branchId,
      "hospitals",
      process.env.database,
    );
    const responseObject = {
      message: "Branch fetched successfully",
      success: true,
      data: result,
    };
    res.json(responseObject);
  } catch (error) {
    console.error("Error fetching branch:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};


export const deleteBranchById = async (req, res) => {
  const { hospitalId, branchId } = req.params;
  const user = req.user;

  if (!hospitalId || !branchId) {
    return res.status(400).json({
      message: "Hospital ID and Branch ID are required",
      success: false,
    });
  }

  try {
    const branchQuery = [{ ID: branchId }];
    if (mongoose.Types.ObjectId.isValid(branchId)) {
      branchQuery.push({ _id: branchId });
    }

    if (!hospitalId || !mongoose.isValidObjectId(hospitalId)) {
      return res.status(400).json({
        success: false,
        message: "Hospital Id is Required",

      })
    }
    let hospital = await HospitalModel.findById(hospitalId).select("trimmedName").lean()

    if (!hospital) {
      return res.status(400).json({
        success: false,
        message: "Hospital Not Found",
      })
    }

    const conn = await getConnection(hospital?.trimmedName)

    const BranchModel = await getBranchModel(conn)

    await BranchModel.findOneAndUpdate({ $or: branchQuery }, { $set: { isDeleted: true } });
    const hospitalQuery = [{ ID: hospitalId }];
    if (mongoose.Types.ObjectId.isValid(hospitalId)) {
      hospitalQuery.push({ _id: hospitalId });
    }
    hospital = await HospitalModel.findOne({ $or: hospitalQuery, isDeleted: { $ne: true } });
    if (hospital && hospital.branches) {
      let modified = false;
      hospital.branches.forEach((branch) => {
        if (
          branch.ID === branchId ||
          (branch._id && branch._id.toString() === branchId)
        ) {
          branch.isDeleted = true;
          branch.deletedAt = new Date();
          modified = true;
        }
      });
      if (modified) {
        hospital.markModified("branches");
        await hospital.save();
      }
    }

    // 3. Audit Log
    try {
      const actorRole = req.user?.type || "Unknown";
      const actorName = req.user?.name || "Unknown User";
      await auditLog({
        name: actorName,
        userId: req.user?.id || req.user?._id,
        ip: req.userIp,
        action: "DELETE_BRANCH",
        role: actorRole,
        module: "Branch Management",
        customMessage: `Branch soft deleted by ${actorRole}.BranchID: ${branchId} `,
      });
    } catch (auditError) {
      console.error("Audit log failed:", auditError.message);
    }

    // //console.log(qu);


    return res.status(200).json({
      success: true,
      message: "Branch soft deleted successfully",
      data: { branchId },
    });
  } catch (error) {
    console.error("CRITICAL ERROR in deleteBranchById:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error during branch deletion",
      error: error.message,
    });
  }
};

// * Fetches all branches for a hospital by hospitalName (from req.params).
// * Returns an array of branch objects (not marked as deleted).
export const getBranchesByHosptialName = async (req, res) => {
  //console.log("hospita", req.params);

  // const { hospitalName } = req.params;
  // if (!hospitalName)
  //   return res.status(400).json({
  //     message: "Hospital name is required",
  //     success: false,
  //   });
  // const trimmedName = hospitalName.trim().toLowerCase().replace(/\s+/g, "");
  // //console.log("trimmedName is :", trimmedName);

  try {
    // const fieldsToKeep = ["ID", "name", "isDeleted"];

    // const hospital = await HospitalModel.findOne({ name: trimmedName })
    const data = await BranchModel.find();
    return res.json({
      message: "success",
      data,
      success: true,
    });
  } catch (error) {
    //console.log("error in fetching data", error);
    return res.json({
      message: "error during fetching branches",
      success: false,
    });
  }
};

// * Soft deletes a hospital by its unique ID (from req.params).
// * Marks the hospital as deleted in the database.
// ! Returns error if ID is missing or hospital is already deleted.
export const deleteHospitalById = async (req, res) => {
  const { id } = req.params;
  if (!id) {
    return res.json({
      message: "ID is required",
      success: false,
    });
  }
  try {
    const result = await HospitalModel.updateOne(
      { ID: id, isDeleted: { $ne: true } },
      { $set: { isDeleted: true } },
    );
    if (result.matchedCount === 0) {
      return res.json({
        message: "No hospital found with this ID or already deleted",
        success: false,
      });
    }
    if (result.modifiedCount === 0) {
      return res.json({
        message: "Hospital already marked as deleted",
        success: false,
      });
    }
    return res.json({
      message: "Hospital deleted successfully",
      success: true,
    });
  } catch (error) {
    console.error("Error in /deleteHospitalById API:", error);
    return res.json({ success: false, message: "Internal server error" });
  }
};

// export const getSuggestions = async (req, res) => {
//   try {

//     const [
//       department,
//       serviceType,
//       empanelmentType,
//       procedureCategory,
//       bedCategory,
//       serviceGroup,
//       specialties,
//       surgery
//     ] = await Promise.all([
//       SuggestionModel.find(),
//       SuggestionModel.find(),
//       SuggestionModel.find(),
//       SuggestionModel.find(),
//       SuggestionModel.find(),
//       SuggestionModel.find(),
//       SuggestionModel.find(),
//       SuggestionModel.find(),
//     ]);

//     // //console.log('empanelment type', empanelmentType);

//     return res.status(200).json({
//       success: true,
//       data: {
//         department,
//         serviceType,
//         empanelmentType,
//         procedureCategory,
//         bedCategory,
//         serviceGroup,
//         specialties,
//         surgery,
//       },
//     });

//   } catch (error) {
//     console.error("Error fetching suggestions:", error);
//     return res.status(500).json({
//       success: false,
//       message: "Internal Server Error",
//     });
//   }
// };

export const getCodeAlerts = async (req, res) => {
  try {

    const { branchId, hospitalId } = req.query

    if (!branchId || !hospitalId || !mongoose.isValidObjectId(branchId) || !mongoose.isValidObjectId(hospitalId)) {
      return res.status(400).json({
        success: false,
        message: "Valid branch id and Hospital id is required",
      });
    }

    // Check hospital exists (master DB)
    const hospital = await HospitalModel.findById({
      _id: hospitalId,
      isDeleted: false,
    }).lean();


    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    const conn = await getConnection(hospital?.trimmedName)
    const CodeAnnouncementModel = await getCodeAnnoucementModel(conn)
    const DepartmentModel = await getDepartmentModel(conn)
    const DoctorModel = await getDoctorModel(conn)

    // Parallel queries (fast)
    const [codeAlerts, departments, doctors] = await Promise.all([
      CodeAnnouncementModel.find({
        isDeleted: false,
        branch: branchId,
        hospital: req.user?.hospital,
      }).select("name color description shortCode branch hospital").lean(),

      DepartmentModel.find({
        isDeleted: false,
        branch: branchId,
      }).select("name").lean(),

      DoctorModel.find({
        isDeleted: false,
        branch: branchId,
      }).select("name specialization").lean(),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        codeAlerts,
        departments,
        doctors,
      },
    });

  } catch (error) {
    console.error("Error fetching data:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};
export const getDashboard = async (req, res) => {
  try {
    const user = req.user;
    const role = user.type?.toLowerCase(); //
    const { branch, hospitalId, startDate, endDate } = req.query;

    //console.log("req.quer",);


    //  Validate hospitalId
    if (!hospitalId || !mongoose.isValidObjectId(hospitalId)) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id is required",
      });
    }

    //  Get hospital
    const hospital = await HospitalModel.findById(hospitalId)
      .select("trimmedName")
      .lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    //  Multi-tenant connection
    const conn = await getConnection(hospital.trimmedName);

    let dashboardData;
    const bfPage = parseInt(req.query.bfPage) || 1;
    const bfLimit = parseInt(req.query.bfLimit) || 10;

    // //console.log("startdata", startDate);
    // //console.log("startdata", endDate);

    const date = {
      startDate: new Date(startDate),
      endDate: new Date(endDate)
    };
    switch (role) {
      case "executive":

        dashboardData = await executiveDashboardService(conn, branch, user, bfPage, bfLimit, date);
        break;

      case "teamleader": // single clean case superManagerDashboardService
        dashboardData = await teamLeaderDashboardService(conn, branch, user, bfPage, bfLimit, date);
        break;

      case "supermanager": // single clean case superManagerDashboardService
        dashboardData = await superManagerDashboardService(conn, branch);
        break;

      case "superadmin": // single clean case superManagerDashboardService
        dashboardData = await superAdminDashboardService(conn, hospitalId, user, date);
        break;

      case "admin": // single clean case superManagerDashboardService
        dashboardData = await superAdminDashboardService(conn, hospitalId, user, date);
        break;
      default:
        return res.status(403).json({
          success: false,
          message: "Unauthorized role"
        });
    }

    res.status(200).json({
      success: true,
      data: dashboardData
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};
export function calculateFilterRange(filter) {
  const now = new Date();

  let start = null;
  let end = null;

  switch (filter) {
    case "today": {
      start = new Date();
      start.setHours(0, 0, 0, 0);

      end = new Date();
      end.setHours(23, 59, 59, 999);
      break;
    }

    case "yesterday": {
      start = new Date();
      start.setDate(start.getDate() - 1);
      start.setHours(0, 0, 0, 0);

      end = new Date(start);
      end.setHours(23, 59, 59, 999);
      break;
    }

    case "last7": {
      start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      end = now;
      break;
    }

    case "last30": {
      start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      end = now;
      break;
    }

    case "last3M": {
      start = new Date();
      start.setMonth(start.getMonth() - 3);
      end = now;
      break;
    }

    default:
      return null;
  }

  return { start, end };
}
//  month mapping
const getLast3Months = () => {
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const currentMonth = new Date().getMonth(); // 0-11

  const result = [];

  for (let i = 2; i >= 0; i--) {
    const index = (currentMonth - i + 12) % 12;
    result.push({
      key: months[index],
      index: index + 1 // mongo month (1-12)
    });
  }

  return result;
};

export const executiveDashboardService = async (conn, branchId, user, bfPage = 1, bfLimit = 10, date) => {
  try {

    // const startDate = calculateFilter(filter);
    // const agentId = user.id;
    const matchStage = {
      // agentId: new mongoose.Types.ObjectId(agentId),
      branchId: new mongoose.Types.ObjectId(branchId),
      isDeleted: false,
      $or: [

        { formStatus: { $exists: false } },
        { formStatus: null },

        {
          formStatus: {
            $nin: [
              FormStatus.PENDING,
              FormStatus.REJECTED,
              // FormStatus.NOTAPPROVED,
              FormStatus.ERRORFORM,
            ],
          },
        },
      ],
      createdAt: {
        $gte: date.startDate,
        $lte: date.endDate,
      },
    };
    // console.log("matchStage", matchStage);


    // if (startDate) {
    //   matchStage.createdAt = {
    //     $gte: startDate
    //   };
    // }

    // Branch-scoped pending follow-ups (all executives in same branch)
    const FilledFormsModel = await getFilledFormsModel(conn)
    const PatientModel = await getPatientModel(conn)
    const DepartmentModel = await getDepartmentModel(conn)
    const DoctorModel = await getDoctorModel(conn)
    // const skip = (bfPage - 1) * bfLimit;

    // const branchFollowupsQuery = branchId
    //   ? FilledFormsModel.aggregate([
    //     {
    //       $match: {
    //         branchId: new mongoose.Types.ObjectId(branchId),
    //         followupStatus: "pending",
    //         isDeleted: false,
    //       },
    //     },
    //     {
    //       $lookup: {
    //         from: "doctors",
    //         localField: "doctor",
    //         foreignField: "_id",
    //         as: "doctor",
    //       },
    //     },
    //     { $unwind: { path: "$doctor", preserveNullAndEmptyArrays: true } },
    //     {
    //       $lookup: {
    //         from: "departments",
    //         localField: "department",
    //         foreignField: "_id",
    //         as: "department",
    //       },
    //     },
    //     { $unwind: { path: "$department", preserveNullAndEmptyArrays: true } },
    //     {
    //       $project: {
    //         _id: 1,
    //         agentId: 1,
    //         purpose: 1,
    //         formType: 1,
    //         callStatus: 1,
    //         createdAt: 1,
    //         agentName: 1,
    //         followupStatus: 1,
    //         callerType: "$formData.callerType",
    //         remarks: "$formData.remarks",
    //         patientName: "$formData.patientDetails.patientName",
    //         patientMobile: "$formData.patientDetails.patientMobile",
    //         referenceFrom: "$formData.referenceFrom",
    //         followupType: "$formData.followupType",
    //         doctorName: "$doctor.name",
    //         departmentName: "$department.name",
    //       },
    //     },
    //     {
    //       $addFields: {
    //         isMine: { $eq: ["$agentId", new mongoose.Types.ObjectId(agentId)] },
    //       },
    //     },
    //     { $sort: { isMine: -1, createdAt: -1 } },
    //     { $skip: skip },
    //     { $limit: bfLimit },
    //   ])
    //   : Promise.resolve([]);

    const [result, branchFollowups, branchFollowupsTotal] = await Promise.all([
      FilledFormsModel.aggregate([
        { $match: matchStage },

        {
          $facet: {
            // ---------------- INBOUND COUNT ----------------
            inboundCount: [
              { $match: { formType: { $regex: "^inbound$", $options: "i" } } },
              { $count: "count" },
            ],

            // ---------------- OUTBOUND COUNT ----------------
            outboundCount: [
              { $match: { formType: { $regex: "^outbound$", $options: "i" } } },
              { $count: "count" },
            ],

            // ---------------- APPOINTMENT FORMS ----------------
            appointmentFormsIn: [ // Fixed: Now matches inbound
              {
                $match: {
                  purpose: { $regex: "^appointment$", $options: "i" },
                  // callStatus: { $regex: "^connected$", $options: "i" },
                  formType: { $regex: "^inbound$", $options: "i" }
                },
              },
              { $count: "count" },
            ],
            appointmentFormsOut: [ // Fixed: Now matches outbound
              {
                $match: {
                  purpose: { $regex: "^appointment$", $options: "i" },
                  // callStatus: { $regex: "^connected$", $options: "i" },
                  formType: { $regex: "^outbound$", $options: "i" }
                },
              },
              { $count: "count" },
            ],
            followup: [ // Fixed: Now matches outbound
              {
                $match: {
                  useForFollowup: true
                },
              },
              { $count: "count" },
            ],
            // TOP INBOUND PURPOSE
            topInboundPurpose: [
              { $match: { formType: "inbound", purpose: { $ne: "" } } },
              {
                $group: {
                  _id: "$purpose",
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  purpose: "$_id",
                  count: 1
                }
              }
            ],

            // TOP OUTBOUND PURPOSE
            topOutboundPurpose: [
              { $match: { formType: "outbound", purpose: { $ne: "" } } },
              {
                $group: {
                  _id: "$purpose",
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  purpose: "$_id",
                  count: 1
                }
              }
            ],

            // TOP REFERENCE
            topReference: [
              {
                $group: {
                  _id: "$formData.referenceFrom",
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  reference: "$_id",
                  count: 1
                }
              }
            ],
            latestAppointment: [
              {
                $match: {
                  ...matchStage,
                  purpose: { $regex: "^appointment$", $options: "i" }
                }
              },

              //  sabse pehle latest 5 nikaalo
              { $sort: { createdAt: -1 } },
              { $limit: 5 },

              // ================= PATIENT =================
              {
                $lookup: {
                  from: PatientModel.collection.name,
                  let: { patientId: "$formData.patientDetails" },
                  pipeline: [
                    {
                      $match: {
                        $expr: { $eq: ["$_id", "$$patientId"] }
                      }
                    },
                    {
                      $project: {
                        patientName: 1,
                        patientMobile: 1,
                        status: 1,
                        gender: 1
                      }
                    }
                  ],
                  as: "patientInfo"
                }
              },
              { $set: { patientInfo: { $first: "$patientInfo" } } },

              // ================= DOCTOR =================
              {
                $lookup: {
                  from: DoctorModel.collection.name,
                  let: { doctorId: "$doctor" },
                  pipeline: [
                    {
                      $match: {
                        $expr: { $eq: ["$_id", "$$doctorId"] }
                      }
                    },
                    {
                      $project: { name: 1 }
                    }
                  ],
                  as: "doctorInfo"
                }
              },
              { $set: { doctorInfo: { $first: "$doctorInfo" } } },

              // ================= DEPARTMENT =================
              {
                $lookup: {
                  from: DepartmentModel.collection.name,
                  let: { deptId: "$department" },
                  pipeline: [
                    {
                      $match: {
                        $expr: { $eq: ["$_id", "$$deptId"] }
                      }
                    },
                    {
                      $project: { name: 1 }
                    }
                  ],
                  as: "departmentInfo"
                }
              },
              { $set: { departmentInfo: { $first: "$departmentInfo" } } },

              // ================= FINAL OUTPUT =================
              {
                $project: {
                  _id: 1,

                  //  Patient
                  patientName: "$patientInfo.patientName",
                  patientMobile: "$patientInfo.patientMobile",
                  patientStatus: "$patientInfo.status",
                  gender: "$patientInfo.gender",

                  //  Appointment
                  appointmentSlot: "$formData.appointmentSlot",
                  patientArrivalTime: "$formData.patientArrivalTime",
                  dateTime: "$formData.dateTime",

                  //  Doctor
                  doctorName: "$doctorInfo.name",

                  //  Department
                  departmentName: "$departmentInfo.name"
                }
              }
            ],
            hourlyStats: [
              {
                $group: {
                  _id: {
                    hour: { $hour: "$createdAt" },
                    formType: "$formType"
                  },
                  count: { $sum: 1 }
                }
              },
              {
                $group: {
                  _id: "$_id.hour",
                  inbound: {
                    $sum: {
                      $cond: [{ $eq: ["$_id.formType", "inbound"] }, "$count", 0]
                    }
                  },
                  outbound: {
                    $sum: {
                      $cond: [{ $eq: ["$_id.formType", "outbound"] }, "$count", 0]
                    }
                  }
                }
              },
              {
                $project: {
                  _id: 0,
                  hour: "$_id",
                  inbound: 1,
                  outbound: 1
                }
              },
              { $sort: { hour: 1 } }
            ],

          }
        }
      ]),
      // branchFollowupsQuery,
    ]);

    const data = result[0] || {};

    const totalInbound = data?.inboundCount?.[0]?.count || 0;
    const totalOutbound = data?.outboundCount?.[0]?.count || 0;

    const apptInbound = data?.appointmentFormsIn?.[0]?.count || 0;
    const apptOutbound = data?.appointmentFormsOut?.[0]?.count || 0;
    const followup = data?.followup?.[0]?.count || 0;

    return {
      analytics: {
        forms: {
          total: totalInbound + totalOutbound,
          inbound: totalInbound,
          outbound: totalOutbound
        },
        appointments: {
          total: apptInbound + apptOutbound, // Fixed: Adding appointment specific data
          inbound: apptInbound,             // Fixed: Mapping to correct key
          outbound: apptOutbound            // Fixed: Mapping to correct key
        },
        followups: followup,
        topInboundPurpose: data.topInboundPurpose || [],
        topOutboundPurpose: data.topOutboundPurpose || [],
        topReference: data?.topReference || [],
        latestAppointment: data.latestAppointment || [],
        hourlyStats: data.hourlyStats || [],
      },
      // branchFollowups: {
      //   data: branchFollowups || [],
      //   total: Math.max(branchFollowupsTotal || 0, (branchFollowups?.length || 0) + (bfPage - 1) * bfLimit),
      //   page: bfPage,
      //   limit: bfLimit
      // }
      // matchStage
    };

  } catch (error) {
    //console.log("error", error);

    throw new Error(error.message);
  }
};

export const teamLeaderDashboardService = async (conn, branchId = null, user, bfPage = 1, bfLimit = 10, date) => {
  try {

    const branchObjectId = new mongoose.Types.ObjectId(branchId);
    const agentId = user.id;
    const skip = (bfPage - 1) * bfLimit;


    const matchStage = {
      isDeleted: false,
      branchId: branchObjectId,
      createdAt: {
        $gte: date.startDate,
        $lte: date.endDate,
      },
      $or: [
        // Case 1: Agar formStatus field document me nahi hai (Normal/Un-edited Form)
        { formStatus: { $exists: false } },
        { formStatus: null },

        // Case 2: Agar formStatus field hai, toh ye rejected/pending/archived wale status nahi hone chahiye
        {
          formStatus: {
            $nin: [
              FormStatus.PENDING,
              FormStatus.REJECTED,
              // FormStatus.NOTAPPROVED,
              FormStatus.ERRORFORM,
            ],
          },
        },
      ],
    };

    const agentFilter = {
      type: "executive",
      isDeleted: false,
      "branches.branchId": { $in: [branchObjectId] }
    };
    // //console.log("agentfilter", agentFilter);
    const FilledFormsModel = await getFilledFormsModel(conn)

    const branchFollowupsQuery = branchId
      ? FilledFormsModel.aggregate([
        {
          $match: {
            branchId: new mongoose.Types.ObjectId(branchId),
            followupStatus: "pending",
            isDeleted: false,
          },
        },
        {
          $lookup: {
            from: "doctors",
            localField: "doctor",
            foreignField: "_id",
            as: "doctor",
          },
        },
        { $unwind: { path: "$doctor", preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: "departments",
            localField: "department",
            foreignField: "_id",
            as: "department",
          },
        },
        { $unwind: { path: "$department", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            agentId: 1,
            purpose: 1,
            formType: 1,
            callStatus: 1,
            createdAt: 1,
            agentName: 1,
            followupStatus: 1,
            callerType: "$formData.callerType",
            remarks: "$formData.remarks",
            patientName: "$formData.patientDetails.patientName",
            patientMobile: "$formData.patientDetails.patientMobile",
            referenceFrom: "$formData.referenceFrom",
            followupType: "$formData.followupType",
            doctorName: "$doctor.name",
            departmentName: "$department.name",
          },
        },
        {
          $addFields: {
            isMine: { $eq: ["$agentId", new mongoose.Types.ObjectId(agentId)] },
          },
        },
        { $sort: { isMine: -1, createdAt: -1 } },
        { $skip: skip },
        { $limit: bfLimit },
      ])
      : Promise.resolve([]);

    const [totalAgents, result, branchFollowups, branchFollowupsTotal] = await Promise.all([
      AdminAndAgentModel.countDocuments(agentFilter),
      FilledFormsModel.aggregate([
        { $match: matchStage },
        {
          $facet: {
            // ---------------- INBOUND COUNT ----------------
            inboundCount: [
              { $match: { formType: { $regex: "^inbound$", $options: "i" } } },
              { $count: "count" },
            ],

            // ---------------- OUTBOUND COUNT ----------------
            outboundCount: [
              { $match: { formType: { $regex: "^outbound$", $options: "i" } } },
              { $count: "count" },
            ],

            // ---------------- APPOINTMENT FORMS ----------------
            appointmentFormsIn: [ // Fixed: Now matches inbound
              {
                $match: {
                  purpose: { $regex: "^appointment$", $options: "i" },
                  // callStatus: { $regex: "^connected$", $options: "i" },
                  formType: { $regex: "^inbound$", $options: "i" }
                },
              },
              { $count: "count" },
            ],
            appointmentFormsOut: [ // Fixed: Now matches outbound
              {
                $match: {
                  purpose: { $regex: "^appointment$", $options: "i" },
                  // callStatus: { $regex: "^connected$", $options: "i" },
                  formType: { $regex: "^outbound$", $options: "i" }
                },
              },
              { $count: "count" },
            ],
            followup: [ // Fixed: Now matches outbound
              {
                $match: {
                  useForFollowup: true
                },
              },
              { $count: "count" },
            ],
            // TOP INBOUND PURPOSE
            topInboundPurpose: [
              { $match: { formType: "inbound", purpose: { $ne: "" } } },
              {
                $group: {
                  _id: "$purpose",
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  purpose: "$_id",
                  count: 1
                }
              }
            ],
            topOutboundPurpose: [
              { $match: { formType: "outbound", purpose: { $ne: "" } } },
              {
                $group: {
                  _id: "$purpose",
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  purpose: "$_id",
                  count: 1
                }
              }
            ],

            connectionStatus: [
              {
                $match: {
                  callStatus: { $exists: true, $ne: "" }
                }
              },
              {
                $group: {
                  _id: {
                    $switch: {
                      branches: [
                        {
                          // Connected
                          case: {
                            $regexMatch: {
                              input: { $toLower: "$callStatus" },
                              regex: "connect"
                            }
                          },
                          then: "connected"
                        },
                        {

                          case: {
                            $regexMatch: {
                              input: { $toLower: "$callStatus" },
                              regex: "drop"
                            }
                          },
                          then: "call-drop"
                        }
                      ],
                      //  baaki sab Not Connected
                      default: "not connected"
                    }
                  },
                  count: { $sum: 1 }
                }
              },
              {
                $project: {
                  _id: 0,
                  callStatus: "$_id",
                  count: 1
                }
              }
            ],
            topReference: [
              {
                $group: {
                  _id: "$formData.referenceFrom",
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  reference: "$_id",
                  count: 1
                }
              }
            ],
            teamOverview: [
              // 1. Filter early (best performance gain)
              {
                $match: {
                  agentId: { $ne: null }
                }
              },

              // 2. Group & compute stats
              {
                $group: {
                  _id: "$agentId",

                  agentName: { $first: "$agentName" },

                  totalCalls: { $sum: 1 },
                }
              },

              // 3. Sort top performers
              {
                $sort: { totalCalls: -1 }
              },

              // 4. Limit early after sort
              {
                $limit: 10
              },

              // 5. Clean output
              {
                $project: {
                  _id: 0,
                  agentId: "$_id",
                  agentName: 1,
                  totalCalls: 1,
                  inbound: 1,
                  outbound: 1,
                  appointments: 1
                }
              }
            ],
            callsDistribution:
              [
                {
                  $group: {
                    _id: "$purpose",
                    count: { $sum: 1 }
                  }
                },
                { $sort: { count: -1 } },
                { $limit: 5 },
                {
                  $project: {
                    _id: 0,
                    purpose: "$_id",
                    count: 1
                  }
                }
              ],



          }
        }
      ]),
      branchFollowupsQuery

    ])
    const data = result[0] || {}
    const calls = data.callsDistribution || [];

    const labels = calls.map(item => item.purpose || "Other");
    const callData = calls.map(item => item.count || 0);

    const totalInbound = data?.inboundCount?.[0]?.count || 0;
    const totalOutbound = data?.outboundCount?.[0]?.count || 0;

    const apptInbound = data?.appointmentFormsIn?.[0]?.count || 0;
    const apptOutbound = data?.appointmentFormsOut?.[0]?.count || 0;
    const followup = data?.followup?.[0]?.count || 0;
    return {
      analytics: {

        totalAgents,

        forms: {
          total: totalInbound + totalOutbound,
          inbound: totalInbound,
          outbound: totalOutbound
        },
        appointments: {
          total: apptInbound + apptOutbound, // Fixed: Adding appointment specific data
          inbound: apptInbound,             // Fixed: Mapping to correct key
          outbound: apptOutbound            // Fixed: Mapping to correct key
        },
        followups: followup,

        topInboundPurpose: data.topInboundPurpose || [],
        topOutboundPurpose: data.topOutboundPurpose || [],
        connectionStatus: data.connectionStatus || [],
        topReference: data.topReference || [],
        teamOverview: data.teamOverview || [],
        callsDistribution: {
          labels,
          callData
        },
      },
      branchFollowups: {
        data: branchFollowups || [],
        total: Math.max(branchFollowupsTotal || 0, (branchFollowups?.length || 0) + (bfPage - 1) * bfLimit),
        page: bfPage,
        limit: bfLimit
      }
    };

  } catch (error) {
    //console.log(error);
    throw new Error(error.message);
  }
}
export const superManagerDashboardService = async (conn, branchId) => {
  try {

    const DoctorModel = await getDoctorModel(conn)
    const DepartmentModel = await getDepartmentModel(conn)
    const FilledFormsModel = await getFilledFormsModel(conn)
    const BranchModel = await getBranchModel(conn)

    //  Validate hospitalId
    if (!branchId || !mongoose.isValidObjectId(branchId)) {
      throw new Error("Valid branch Id is required")
    }

    //  Get hospital
    const branch = await BranchModel.findById(branchId).lean();

    if (!branch) {
      return res.status(404).json({
        success: false,
        message: "Branch not found",
      });
    }



    const notAre = ["superadmin", "admin", "supermanager", "doctor"];
    const branchObjectId = new mongoose.Types.ObjectId(branchId);
    const matchStage = {
      branchId: branchObjectId,
      $or: [

        { formStatus: { $exists: false } },
        { formStatus: null },

        {
          formStatus: {
            $nin: [
              FormStatus.PENDING,
              FormStatus.REJECTED,
              // FormStatus.NOTAPPROVED,
              FormStatus.ERRORFORM,
            ],
          },
        },
      ],
    }
    const [totalDoctors, totalDepartment, totalUsers, aggResult] = await Promise.all([
      DoctorModel.countDocuments({ branch: branchId }),

      DepartmentModel.countDocuments({ branch: branchId }),

      AdminAndAgentModel.countDocuments({
        "branches.branchId": branchObjectId,
        type: { $nin: notAre }
      }),



      FilledFormsModel.aggregate([
        { $match: matchStage },
        {
          $facet: {

            // ---------------- INBOUND COUNT ----------------
            inboundCount: [
              { $match: { formType: { $regex: "^inbound$", $options: "i" } } },
              { $count: "count" },
            ],

            // ---------------- OUTBOUND COUNT ----------------
            outboundCount: [
              { $match: { formType: { $regex: "^outbound$", $options: "i" } } },
              { $count: "count" },
            ],

            // ---------------- APPOINTMENT FORMS ----------------
            appointmentFormsIn: [ // Fixed: Now matches inbound
              {
                $match: {
                  purpose: { $regex: "^appointment$", $options: "i" },
                  // callStatus: { $regex: "^connected$", $options: "i" },
                  formType: { $regex: "^inbound$", $options: "i" }
                },
              },
              { $count: "count" },
            ],
            appointmentFormsOut: [ // Fixed: Now matches outbound
              {
                $match: {
                  purpose: { $regex: "^appointment$", $options: "i" },
                  // callStatus: { $regex: "^connected$", $options: "i" },
                  formType: { $regex: "^outbound$", $options: "i" }
                },
              },
              { $count: "count" },
            ],
            topInboundPurpose: [
              { $match: { formType: "inbound", purpose: { $ne: "" } } },
              {
                $group: {
                  _id: "$purpose",
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  purpose: "$_id",
                  count: 1
                }
              }
            ],

            // TOP OUTBOUND PURPOSE
            topOutboundPurpose: [
              { $match: { formType: "outbound", purpose: { $ne: "" } } },
              {
                $group: {
                  _id: "$purpose",
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  purpose: "$_id",
                  count: 1
                }
              }
            ],

            topReference: [
              {
                $group: {
                  _id: "$formData.referenceFrom",
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  reference: "$_id",
                  count: 1
                }
              }
            ],
            callCategorization: [
              {
                $lookup: {
                  from: "doctors",
                  localField: "doctor",
                  foreignField: "_id",
                  as: "doctor"
                }
              },
              {
                $unwind: {
                  path: "$doctor",
                  preserveNullAndEmptyArrays: true
                }
              },
              {
                $project: {
                  month: { $month: "$createdAt" },

                  // lightweight fields
                  location: "$formData.location",
                  age: "$formData.patientDetails.patientAge",

                  gender: {
                    $ifNull: ["$formData.patientDetails.gender", "Unknown"]
                  },

                  doctor: {
                    $ifNull: ["$doctor.name", "Unknown"]
                  },

                  poc: {
                    $ifNull: ["$purpose", ""]
                  },

                  //  Appointment (fast + safe)
                  appointment: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ["$purpose", null] },
                          { $ne: ["$purpose", ""] },
                          { $eq: ["$purpose", "Appointment"] }
                        ]
                      },
                      1,
                      0
                    ]
                  },

                  //  New Patient (inline normalize)
                  newPatient: {
                    $cond: [
                      {
                        $eq: [
                          {
                            $toLower: {
                              $trim: {
                                input: {
                                  $ifNull: ["$formData.patientDetails.status", ""]
                                }
                              }
                            }
                          },
                          "new"
                        ]
                      },
                      1,
                      0
                    ]
                  },

                  //  Old Patient
                  oldPatient: {
                    $cond: [
                      {
                        $eq: [
                          {
                            $toLower: {
                              $trim: {
                                input: {
                                  $ifNull: ["$formData.patientDetails.status", ""]
                                }
                              }
                            }
                          },
                          "old"
                        ]
                      },
                      1,
                      0
                    ]
                  }
                }
              }
            ]
          }
        }
      ])
    ]);

    const raw = aggResult[0] || {};



    const last3Months = getLast3Months();
    const allowedMonths = last3Months.map(m => m.index);
    const allowedMonthKeys = last3Months.map(m => m.key);

    const categories = {
      location: {},
      age: {},
      gender: {},
      doctor: {},
      poc: {},
      appointment: {},
      newPatient: {},
      oldPatient: {},

    };

    (raw.callCategorization || []).forEach(item => {
      //skip unwanted months
      if (!allowedMonths.includes(item.month)) return;

      const monthKey = last3Months.find(m => m.index === item.month)?.key;
      if (!monthKey) return;

      Object.keys(categories).forEach(key => {
        if (["appointment", "newPatient", "oldPatient"].includes(key)) {
          // Boolean flags: only count when true (1)
          if (item[key] === 1) {
            if (!categories[key]["count"]) {
              categories[key]["count"] = Object.fromEntries(allowedMonthKeys.map(m => [m, 0]));
            }
            categories[key]["count"][monthKey]++;
          }
        } else {
          // Categorical fields: group by value
          const value = item[key] || "Unknown";

          if (!categories[key][value]) {
            // only last 3 months keys
            categories[key][value] = {
              name: value,
              ...Object.fromEntries(allowedMonthKeys.map(m => [m, 0]))
            };
          }

          categories[key][value][monthKey]++;
        }
      });
    });
    const callCategorizationFinal = {};

    Object.keys(categories).forEach(key => {
      callCategorizationFinal[key] = Object.values(categories[key]).filter(
        item =>
          item.name !== "Unknown" &&
          item.name !== "" &&
          item.name !== null
      );
    });

    const totalInbound = raw?.inboundCount?.[0]?.count || 0;
    const totalOutbound = raw?.outboundCount?.[0]?.count || 0;
    const totalForms = totalInbound + totalOutbound || 0;

    // //console.log("totalInbound", totalInbound)
    // //console.log("totalOutbound", totalOutbound)

    const apptInbound = raw?.appointmentFormsIn?.[0]?.count || 0;
    const apptOutbound = raw?.appointmentFormsOut?.[0]?.count || 0;
    const appointmentForms = apptInbound + apptOutbound || 0;

    return {
      analytics: {
        totalUsers,
        totalDoctors,
        totalDepartment,
        totalForms: totalForms || 0,
        appointmentForms: appointmentForms || 0,
        topInboundPurpose: raw.topInboundPurpose || [],
        topOutboundPurpose: raw.topOutboundPurpose,
        topReference: raw.topReference || [],
        callCategorization: callCategorizationFinal
      }
    };

  } catch (error) {
    //console.log(error);

    throw new Error(error.message);
  }
};
export const superAdminDashboardService = async (
  conn,
  hospitalId,
  user,
  date
) => {
  try {
    const FilledFormsModel = getFilledFormsModel(conn);
    const BranchModel = getBranchModel(conn);
    const PatientModel = getPatientModel(conn);
    const LeadModel = getLeadModel(conn)

    const profile = await AdminAndAgentModel.findById(user.id)
      .select("type")
      .lean();

    if (!profile) {
      throw new Error("User not found");
    }

    const role = profile.type?.toLowerCase();

    const hospitalObjectId = new mongoose.Types.ObjectId(
      hospitalId
    );
    // base match




    const matchStage = {
      isDeleted: false,
      $or: [

        { formStatus: { $exists: false } },
        { formStatus: null },

        {
          formStatus: {
            $nin: [
              FormStatus.PENDING,
              FormStatus.REJECTED,
              // FormStatus.NOTAPPROVED,
              FormStatus.ERRORFORM,
            ],
          },
        },
      ],
      createdAt: {
        $gte: date.startDate,
        $lte: date.endDate,
      },
    };

    const userQuery = {
      isDeleted: false,

      hospitals: {
        $elemMatch: {
          hospitalId: hospitalObjectId
        }
      },

      ...(role === "admin" || role === "superadmin"
        ? {
          type: { $nin: ["superadmin", "admin", "doctor"] }
        }
        : {})
    };
    const startDate = new Date();
    startDate.setMonth(startDate.getMonth() - 2);


    //console.log("matchstage", matchStage)

    const [
      totalUsers,
      totalBranches,
      recentActivity,
      dashboardAgg,
      patientData,
      leadsData
    ] = await Promise.all([

      AdminAndAgentModel.countDocuments(userQuery),

      // TOTAL BRANCHES
      BranchModel.countDocuments({
        isDeleted: false,
      }),

      // RECENT ACTIVITY
      AuditLog.aggregate([
        ...(role === "admin"
          ? [
            {
              $match: {
                userId: user.id,
              },
            },
          ]
          : []),

        {
          $sort: {
            createdAt: -1,
          },
        },

        {
          $project: {
            newData: 0,
            oldData: 0,
            ip: 0,
          },
        },

        {
          $limit: 5,
        },
      ]),

      // DASHBOARD ANALYTICS
      FilledFormsModel.aggregate([
        {
          $match: matchStage
        },

        {
          $facet: {

            // ---------------- INBOUND COUNT ----------------
            inboundCount: [
              { $match: { formType: { $regex: "^inbound$", $options: "i" } } },
              { $count: "count" },
            ],

            // ---------------- OUTBOUND COUNT ----------------
            outboundCount: [
              { $match: { formType: { $regex: "^outbound$", $options: "i" } } },
              { $count: "count" },
            ],

            // ---------------- APPOINTMENT FORMS ----------------
            appointmentFormsIn: [ // Fixed: Now matches inbound
              {
                $match: {
                  purpose: { $regex: "^appointment$", $options: "i" },
                  // callStatus: { $regex: "^connected$", $options: "i" },
                  formType: { $regex: "^inbound$", $options: "i" }
                },
              },
              { $count: "count" },
            ],
            appointmentFormsOut: [ // Fixed: Now matches outbound
              {
                $match: {
                  purpose: { $regex: "^appointment$", $options: "i" },
                  // callStatus: { $regex: "^connected$", $options: "i" },
                  formType: { $regex: "^outbound$", $options: "i" }
                },
              },
              { $count: "count" },
            ],
            // ---------------- TOP INBOUND PURPOSE ----------------
            topInboundPurpose: [
              {
                $match: {
                  formType: "inbound",
                  purpose: { $nin: ["", null] },
                },
              },
              {
                $group: {
                  _id: "$purpose",
                  count: { $sum: 1 },
                },
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  purpose: "$_id",
                  count: 1,
                },
              },
            ],

            // ---------------- TOP OUTBOUND PURPOSE ----------------
            topOutboundPurpose: [
              {
                $match: {
                  formType: "outbound",
                  purpose: { $nin: ["", null] },
                },
              },
              {
                $group: {
                  _id: "$purpose",
                  count: { $sum: 1 },
                },
              },
              { $sort: { count: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  purpose: "$_id",
                  count: 1,
                },
              },
            ],

            teamOverview: [
              // 1. Filter early (best performance gain)
              {
                $match: {
                  agentId: { $ne: null }
                }
              },

              // 2. Group & compute stats
              {
                $group: {
                  _id: "$agentId",

                  agentName: { $first: "$agentName" },

                  totalCalls: { $sum: 1 },
                }
              },

              // 3. Sort top performers
              {
                $sort: { totalCalls: -1 }
              },

              // 4. Limit early after sort
              {
                $limit: 10
              },

              // 5. Clean output
              {
                $project: {
                  _id: 0,
                  agentId: "$_id",
                  agentName: 1,
                  totalCalls: 1,

                }
              }
            ],
            callCategorization: [
              {
                $group: {
                  _id: {
                    month: {
                      $dateToString: {
                        format: "%b",
                        date: "$createdAt",
                      },
                    },
                  },

                  appointment: {
                    $sum: {
                      $cond: [
                        {
                          $regexMatch: {
                            input: "$purpose",
                            regex: /^appointment$/i,
                          },
                        },
                        1,
                        0,
                      ],
                    },
                  },
                },
              },
              {
                $project: {
                  _id: 0,
                  month: "$_id.month",
                  appointment: 1,
                },
              },
            ],
          },
        }
      ]).allowDiskUse(true),

      // UNIQUE PATIENT MONTH-WISE
      PatientModel.aggregate([
        {
          $match: {
            isDeleted: false,
            patientMobile: {
              $nin: [null, ""],
            },
          },
        },

        // UNIQUE PATIENT PER MONTH
        {
          $group: {
            _id: {
              month: {
                $dateToString: {
                  format: "%B",
                  date: "$createdAt",
                },
              },

              monthNumber: {
                $month: "$createdAt",
              },

              patientMobile: "$patientMobile",
            },
          },
        },

        // MONTH-WISE COUNT
        {
          $group: {
            _id: {
              month: "$_id.month",
              monthNumber: "$_id.monthNumber",
            },

            newPatients: {
              $sum: 1,
            },
          },
        },

        {
          $sort: {
            "_id.monthNumber": 1,
          },
        },

        {
          $project: {
            _id: 0,
            month: "$_id.month",
            newPatients: 1,
          },
        },
      ]).allowDiskUse(true),

      LeadModel.aggregate([
        {
          $group: {
            _id: null,
            totalLeads: { $sum: 1 },
            confirmedLeads: {
              $sum: { $cond: [{ $eq: ["$leadStatus", "CONFIRMED"] }, 1, 0] }
            },
            cancelledLeads: {
              $sum: { $cond: [{ $eq: ["$leadStatus", "CANCELLED"] }, 1, 0] }
            },
            // appointmentBookings: {
            //   $sum: { $cond: [{ $eq: ["$leadType", "APPOINTMENT_BOOKING"] }, 1, 0] }
            // },
            // callbackRequests: {
            //   $sum: { $cond: [{ $eq: ["$leadType", "CALLBACK_REQUEST"] }, 1, 0] }
            // }
          }
        }
      ])

    ]);



    // //console.log(JSON.stringify(patientData, null, 2));

    let formattedPatientData = patientData;

    if (patientData.length < 3) {
      const currentDate = new Date();

      const last3Months = [];

      for (let i = 2; i >= 0; i--) {
        const d = new Date();

        d.setMonth(currentDate.getMonth() - i);

        last3Months.push({
          month: d.toLocaleString("default", {
            month: "short",
          }),
          fullMonth: d.toLocaleString("default", {
            month: "long",
          }),
        });
      }

      formattedPatientData = last3Months.map((m) => {
        const found = patientData.find(
          (item) => item.month === m.fullMonth
        );

        return {
          month: m.month,
          newPatients: found?.newPatients || 0,
        };
      });
    }
    // //console.log("formattedPatientData", formattedPatientData);

    // transform chart data
    const analytics = dashboardAgg?.[0] || {};

    const leadsMetrices = leadsData[0] || {};
    // const callCategorization = {
    //   appointment: analytics.callCategorization || [],
    //   newPatient: formattedPatientData
    // };
    // // callCategorization.newPatient.push({
    // //   month: item._id,
    // //   count: item.newPatient,
    // // });

    // // callCategorization.oldPatient.push({
    // //   month: item._id,
    // //   count: item.oldPatient,
    // // });

    const totalInbound = analytics?.inboundCount?.[0]?.count || 0;
    const totalOutbound = analytics?.outboundCount?.[0]?.count || 0;

    const apptInbound = analytics?.appointmentFormsIn?.[0]?.count || 0;
    const apptOutbound = analytics?.appointmentFormsOut?.[0]?.count || 0;
    return {
      analytics: {

        totalUsers,
        totalBranches,
        forms: {
          total: totalInbound + totalOutbound,
          inbound: totalInbound,
          outbound: totalOutbound
        },
        appointments: {
          total: apptInbound + apptOutbound, // Fixed: Adding appointment specific data
          inbound: apptInbound,             // Fixed: Mapping to correct key
          outbound: apptOutbound            // Fixed: Mapping to correct key
        },

        leadsMetrices: {
          totalLeads: leadsMetrices?.totalLeads || 0,
          confirmedLeads: leadsMetrices?.confirmedLeads || 0,
          cancelledLeads: leadsMetrices?.cancelledLeads || 0,
          // appointmentBookings: leadsMetrices?.appointmentBookings || 0,
          // callbackRequests: leadsMetrices?.callbackRequests || 0
        },
        topInboundPurpose:
          analytics.topInboundPurpose || [],

        topOutboundPurpose:
          analytics.topOutboundPurpose || [],

        teamOverview:
          analytics.teamOverview || [],

        // callCategorization,

        recentActivity,
      },
    };
  } catch (error) {
    console.error(
      "superAdminDashboardService Error:",
      error
    );

    throw new Error(
      error?.message || "Dashboard fetch failed"
    );
  }
};
export const uploadBranchCSV = async (req, res) => {
  let session;

  try {
    const { hosId, branchId } = req.query;
    const { type } = req.body;

    const file = req.files?.csv?.[0];

    if (!file) {
      return res.status(400).json({ message: "CSV file required" });
    }

    if (!type) {
      return res.status(400).json({ message: "Type is required" });
    }

    if (
      !hosId ||
      !branchId ||
      !mongoose.Types.ObjectId.isValid(hosId) ||
      !mongoose.Types.ObjectId.isValid(branchId)
    ) {
      return res.status(400).json({ message: "Invalid IDs" });
    }

    const hospital = await HospitalModel.findById(hosId).lean();
    if (!hospital) {
      return res.status(404).json({ message: "Hospital not found" });
    }

    const conn = await getConnection(hospital.trimmedName);

    //  Start Transaction
    session = await conn.startSession();
    session.startTransaction();

    if (!req.csvFilePath) {
      return res.status(400).json({ message: "CSV file path not found" });
    }

    //Read CSV
    const rows = [];

    await new Promise((resolve, reject) => {
      fs.createReadStream(req.csvFilePath)
        .pipe(csv())
        .on("data", (data) => {
          //  Clean row
          const cleanedRow = {};

          Object.keys(data).forEach((key) => {
            let value = data[key];

            // 
            if (value === null || value === undefined) {
              cleanedRow[key] = "";
            } else {
              // trim + remove extra spaces
              cleanedRow[key] = value.toString().trim();
            }
          });

          // 
          const isEmpty = Object.values(cleanedRow).every(
            (val) => val === ""
          );

          if (!isEmpty) {
            rows.push(cleanedRow);
          }
        })
        .on("end", resolve)
        .on("error", reject);
    });
    const normalize = (val) => val?.trim();

    let result; // uploadBranchCSV FIX (let instead of const)
    switch (type.toLowerCase()) {
      case "doctor":
        result = await uploadDoctorCSV({
          conn,
          branchId,
          rows,
          normalize,
          session,
        });
        break;

      case "department":
        result = await uploadDoctorCSV({
          conn,
          branchId,
          rows,
          normalize,
          session,
        });
        break;

      case "empanelment":
        result = await uploadEmpanelmentCSV({
          conn,
          branchId,
          rows,
          normalize,
          session,
        });
        break;

      case "testlab":
        result = await uploadLabTestCSV({
          conn,
          branchId,
          rows,
          normalize,
          session,
        });
        break;

      default:
        throw new Error("Invalid type provided");
    }

    //  Commit Transaction
    await session.commitTransaction();
    await session.endSession();

    fs.unlinkSync(req.csvFilePath);

    return res.status(200).json({
      success: true,
      message: `${type} bulk upload successful`,
      result,
    });

  } catch (error) {
    if (session) {
      await session.abortTransaction();
      await session.endSession();
    }

    if (req.file?.path) {
      fs.unlink(req.csvFilePath, () => { });
    }

    console.error("Upload Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Bulk upload failed",
      error: error.message,
    });
  }
};
const normalize = (value = "") => {
  return value
    .toString()
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
};

const uploadDoctorCSV = async ({
  conn,
  branchId,
  rows,
  session,
}) => {
  try {
    const DepartmentModel =
      getDepartmentModel(conn);

    const DoctorModel =
      getDoctorModel(conn);

    const branchObjectId =
      toObjectId(branchId);
    const splitPipe = (val) => {
      if (val == null) return [];

      return String(val)
        .split("|")
        .map(v => v.trim())
        .filter(Boolean);
    };
    const cleanPhone = (val) => {
      if (!val) return "";

      return val
        .toString()
        .replace(/\D/g, "");
    };

    // =========================
    // EXISTING DOCTORS
    // =========================

    const existingDoctors =
      await DoctorModel.find({
        branch: branchObjectId,
        isDeleted: false,
      })
        .select("name")
        .lean();

    const existingDoctorSet =
      new Set(
        existingDoctors.map((d) =>
          normalize(d.name)
        )
      );

    // =========================
    // EXISTING DEPARTMENTS
    // =========================

    const departments =
      await DepartmentModel.find({
        branch: branchObjectId,
        isDeleted: false,
      }).session(session);

    const deptMap = {};

    departments.forEach((dept) => {
      const key = normalize(dept.name);

      deptMap[key] = dept._id;

      console.log(
        "EXISTING DEPT =>",
        dept.name,
        key,
        dept._id
      );
    });

    // =========================
    // CREATE NEW DEPARTMENTS
    // =========================

    const newDepartmentsMap = {};

    for (const row of rows) {
      const deptName =
        row?.department?.trim();

      if (!deptName) continue;

      const normalizedDept =
        normalize(deptName);

      if (
        !deptMap[normalizedDept] &&
        !newDepartmentsMap[
        normalizedDept
        ]
      ) {
        newDepartmentsMap[
          normalizedDept
        ] = {
          name: deptName,
          branch: branchObjectId,
        };
      }
    }

    const newDepartments =
      Object.values(newDepartmentsMap);

    if (newDepartments.length > 0) {
      const createdDepartments =
        await DepartmentModel.insertMany(
          newDepartments,
          { session }
        );

      createdDepartments.forEach(
        (dept) => {
          const key = normalize(
            dept.name
          );

          deptMap[key] = dept._id;

          console.log(
            "NEW DEPT =>",
            dept.name,
            key,
            dept._id
          );
        }
      );
    }

    console.log(
      "FINAL DEPT MAP =>",
      deptMap
    );


    const doctorsToInsert = [];

    for (const row of rows) {
      try {
        if (!row?.name?.trim())
          continue;

        const normalizedName =
          normalize(row.name);

        // DUPLICATE SKIP

        if (
          existingDoctorSet.has(
            normalizedName
          )
        ) {
          console.log(
            "DUPLICATE SKIPPED =>",
            row.name
          );

          continue;
        }

        existingDoctorSet.add(
          normalizedName
        );

        const surgeries =
          await updateSuggestions(
            conn,
            "surgery",
            splitPipe(row?.surgeries || [])
          );

        const specialties =
          await updateSuggestions(
            conn,
            "speciality",
            splitPipe(row?.specialties || [])
          );

        // =========================
        // DEPARTMENT MATCH
        // =========================

        const normalizedDept =
          normalize(
            row?.department || ""
          );

        const departmentId =
          deptMap[normalizedDept];

        console.log(
          "DEPARTMENT CHECK =>",
          {
            original:
              row?.department,
            normalized:
              normalizedDept,
            departmentId,
          }
        );

        let doc =
        {
          branch: branchObjectId,

          department:
            departmentId || null,

          name:
            row?.name?.trim(),

          specialization:
            row?.specialization?.trim() ||
            "",

          title:
            row?.title?.trim()?.toLowerCase() ||
            "",

          opdNo:
            row?.opdNo?.trim() ||
            "",

          type:
            row?.type
              ?.trim()
              ?.toLowerCase() ||
            "visiting",

          contactNumber:
            cleanPhone(
              row?.contactNumber
            ),

          whatsappNumber:
            cleanPhone(
              row?.whatsappNumber
            ),

          designation:
            row?.designation?.trim() ||
            "",

          additionalInfo:
            row?.additionalInfo?.trim() ||
            "",

          floor:
            row?.floor?.trim() ||
            "",

          degrees: splitPipe(row?.degrees),

          specialties,

          surgeries,

          experience:
            Number(
              row?.experience
            ) || 0,

          consultationCharges:
            Number(
              row?.consultationCharges
            ) || 0,

          teleMedicine:
            row?.teleMedicine ===
              "TRUE"
              ? "Yes"
              : "No",

          timings: {
            morning: {
              start:
                row?.morningStart?.trim() ||
                "",

              end:
                row?.morningEnd?.trim() ||
                "",
            },

            evening: {
              start:
                row?.eveningStart?.trim() ||
                "",

              end:
                row?.eveningEnd?.trim() ||
                "",
            },

            custom: {
              start:
                row?.customStart?.trim() ||
                "",

              end:
                row?.customEnd?.trim() ||
                "",
            },
          },

          videoConsultation: {
            enabled:
              row?.videoEnabled ===
              "TRUE",

            charges:
              Number(
                row?.videoCharges
              ) || 0,

            days: splitPipe(row?.videoConsultationDays),

            timeSlot:
              row?.videoTimeSlot ||
              "",

            startTime:
              row?.videoStartTime ||
              "",

            endTime:
              row?.videoEndTime ||
              "",
          },

          opdDays: splitPipe(row?.opdDays),

        }

        doc.slots = await generateDoctorSlots(doc);
        // //console.log("slots:", slots);
        // //console.log("isPromise:", slots instanceof Promise);
        // //console.log("constructor:", slots?.constructor?.name);

        doctorsToInsert.push(doc);
      } catch (innerError) {
        console.log(
          "ROW PROCESS ERROR =>",
          row?.name
        );

        //console.log(innerError);
      }
    }

    console.log(
      "FINAL doctorsToInsert =>",
      JSON.stringify(
        doctorsToInsert,
        null,
        2
      )
    );

    // =========================
    // INSERT DOCTORS
    // =========================

    let insertedDoctors = [];

    if (doctorsToInsert.length > 0) {
      insertedDoctors =
        await DoctorModel.insertMany(
          doctorsToInsert,
          {
            session,
            ordered: true,
          }
        );
    }

    console.log(
      "insertedDoctors =>",
      insertedDoctors.length
    );

    // =========================
    // UPDATE DEPARTMENTS
    // =========================

    const deptDoctorMap = {};

    insertedDoctors.forEach((doc) => {
      if (!doc.department)
        return;

      const deptId =
        doc.department.toString();

      if (!deptDoctorMap[deptId]) {
        deptDoctorMap[deptId] = [];
      }

      deptDoctorMap[deptId].push(
        doc._id
      );
    });

    await Promise.all(
      Object.entries(
        deptDoctorMap
      ).map(
        ([deptId, doctorIds]) =>
          DepartmentModel.updateOne(
            { _id: deptId },
            {
              $addToSet: {
                doctors: {
                  $each: doctorIds,
                },
              },
            },
            { session }
          )
      )
    );

    return {
      inserted:
        insertedDoctors.length,

      skipped:
        rows.length -
        insertedDoctors.length,

      doctors: insertedDoctors,
    };
  } catch (error) {
    console.log(
      "uploadDoctorCSV ERROR =>",
      error
    );

    throw new Error(
      error.message ||
      "Error To Upload Doctors"
    );
  }
};
const uploadEmpanelmentCSV = async ({ conn, branchId, rows, normalize, session }) => {
  try {
    const EmpanelmentModel = getEmpanelmentModel(conn);
    const DepartmentModel = getDepartmentModel(conn);
    const DoctorModel = getDoctorModel(conn);

    const branchObjectId = toObjectId(branchId);

    const splitComma = (val) =>
      val?.split(",").map((v) => v.trim()).filter(Boolean) || [];

    const doctorsSet = new Set();
    const deptSet = new Set();
    const treatableSet = new Set();

    //  STEP 1: Normalize + Validate
    const processedRows = rows.map((row, index) => {
      if (!row.policyName || !row.typeOfCoverage) {
        throw new Error(`Row ${index + 1}: Policy Name & Type of Coverage required`);
      }

      if (!row.doctor && !row.department) {
        throw new Error(`Row ${index + 1}: Doctor or Department required`);
      }

      const doctorNorm = row.doctor ? row.doctor.trim() : null;
      const deptNorm = row.department ? row.department.trim() : null;
      const policyNorm = normalize(row.policyName);

      if (doctorNorm) doctorsSet.add(doctorNorm);
      if (deptNorm) deptSet.add(deptNorm);

      const treatableArr = splitComma(row.treatableAreas);
      treatableArr.forEach((t) => treatableSet.add(t));

      return {
        ...row,
        doctorNorm,
        deptNorm,
        policyNorm,
        treatableArr,
      };
    });

    //  STEP 2: Fetch Doctors & Departments
    const [doctors, departments] = await Promise.all([
      DoctorModel.find({
        name: { $in: Array.from(doctorsSet) },
        branch: branchObjectId,
        isDeleted: false,
      }).session(session),

      DepartmentModel.find({
        name: { $in: Array.from(deptSet) },
        branch: branchObjectId,
        isDeleted: false,
      }).session(session),
    ]);

    //  STEP 3: Create Maps (normalized)
    const doctorMap = {};
    doctors.forEach((d) => {
      doctorMap[normalize(d.name)] = d._id;
    });

    const deptMap = {};
    departments.forEach((d) => {
      deptMap[normalize(d.name)] = d._id;
    });

    if (!Object.keys(doctorMap).length && !Object.keys(deptMap).length) {
      throw new Error("No doctors or departments found in the branch.");
    }

    //  STEP 4: Treatable Areas
    let treatableMap = {};
    if (treatableSet.size) {
      const allTreatables = Array.from(treatableSet);

      const treatableIds = await updateSuggestions(
        conn,
        "speciality",
        allTreatables
      );

      allTreatables.forEach((t, i) => {
        treatableMap[t] = treatableIds[i];
      });
    }

    //  STEP 5: Group by Policy
    const empanelmentMap = {};

    for (const row of processedRows) {
      const key = row.policyNorm;

      if (!empanelmentMap[key]) {
        empanelmentMap[key] = {
          typeOfCoverage: row.typeOfCoverage,
          policyName: row.policyName,
          branch: branchObjectId,
          coveringAreasOfSpeciality: splitComma(row.coveringAreasOfSpeciality),
          additionalRemarks: row.additionalRemarks,
          coverageOptions: [],
        };
      }

      const treatableAreaIds = row.treatableArr
        .map((t) => treatableMap[t])
        .filter(Boolean);

      empanelmentMap[key].coverageOptions.push({
        doctor: doctorMap[row.doctorNorm] || null,
        department: deptMap[row.deptNorm] || null,
        service: splitComma(row.service),
        treatableAreas: treatableAreaIds,
        coverageLimit: row.coverageLimit,
        notes: row.notes,
      });
    }

    let finalData = Object.values(empanelmentMap);

    //  STEP 6: POLICY DUPLICATE CHECK 
    const existingPolicies = await EmpanelmentModel.find({
      branch: branchObjectId,
      isDeleted: false,
      policyName: { $in: finalData.map(d => d.policyName) }
    }).select("policyName").lean();

    const existingPolicySet = new Set(
      existingPolicies.map(p => normalize(p.policyName))
    );

    const filteredData = finalData.filter(emp => {
      const key = normalize(emp.policyName);

      if (existingPolicySet.has(key)) {
        return false; //  skip duplicate policy
      }

      existingPolicySet.add(key);
      return true;
    });

    //  STEP 7: Insert
    const chunkSize = 500;
    let insertedDocs = [];

    for (let i = 0; i < filteredData.length; i += chunkSize) {
      const chunk = filteredData.slice(i, i + chunkSize);

      const inserted = await EmpanelmentModel.insertMany(chunk, {
        session,
        ordered: false,
      });

      insertedDocs.push(...inserted);
    }

    return {
      inserted: insertedDocs.length,
      skipped: finalData.length - filteredData.length, //  useful info
      data: insertedDocs,
    };

  } catch (error) {
    throw Error(error.message || "Error To Upload Empanelment");
  }
};

const splitComma = (val) =>
  val ? val.split(",").map((v) => v.trim()).filter(Boolean) : [];
const uploadLabTestCSV = async ({ conn, branchId, rows, normalize, session }) => {
  try {
    const LabTestModel = getLabTestModel(conn);
    const DepartmentModel = getDepartmentModel(conn);

    const branchObjectId = toObjectId(branchId);

    //  STEP 1: Fetch Departments
    const departments = await DepartmentModel.find({
      branch: branchObjectId,
      isDeleted: false,
    }).session(session);

    const deptMap = {};
    departments.forEach((d) => {
      deptMap[d._id.toString()] = d._id;
    });

    //  STEP 2: Collect serviceGroups
    const serviceGroupSet = new Set();
    rows.forEach((r) => {
      if (r.serviceGroup) serviceGroupSet.add(r.serviceGroup);
    });

    //  STEP 3: Create/Get serviceGroup IDs
    let serviceGroupMap = {};
    if (serviceGroupSet.size) {
      const allGroups = Array.from(serviceGroupSet);

      const ids = await updateSuggestions(conn, "serviceGroup", allGroups);

      allGroups.forEach((g, i) => {
        serviceGroupMap[g] = ids[i];
      });
    }

    //  STEP 4: Existing LabTests (duplicate check)
    const testCodes = rows.map((r) => r.testCode).filter(Boolean);

    const existingTests = await LabTestModel.find({
      branch: branchObjectId,
      testCode: { $in: testCodes },
    })
      .select("testCode")
      .lean();

    const existingSet = new Set(existingTests.map((t) => t.testCode));

    //  STEP 5: Prepare Data
    const testsToInsert = [];
    const testCodeToIndex = {}; // for package mapping

    for (const row of rows) {
      if (!row.testName) continue;

      if (existingSet.has(row.testCode)) {
        continue; //  skip duplicate
      }

      existingSet.add(row.testCode);

      const doc = {
        branch: branchObjectId,
        location: row.location,
        testCode: row.testCode,
        testName: row.testName,
        testType: row.testType,
        department: deptMap[row.department] || null,
        serviceGroup: serviceGroupMap[row.serviceGroup] || null,
        serviceCharge: Number(row.serviceCharge) || 0,
        floor: row.floor,
        description: row.description,
        categoryApplicability: splitComma(row.categoryApplicability),
        packageTests: [], //  later fill
        precaution: row.precaution,
        remarks: row.remarks,
        serviceTime: row.serviceTime,
        source: row.source,
        tatReport: row.tatReport,
      };

      testCodeToIndex[row.testCode] = testsToInsert.length;
      testsToInsert.push(doc);
    }

    //  STEP 6: Insert Tests
    const insertedTests = await LabTestModel.insertMany(testsToInsert, {
      session,
      ordered: false,
    });

    //  STEP 7: Create Map (testCode → _id)
    const codeToIdMap = {};
    insertedTests.forEach((t) => {
      codeToIdMap[t.testCode] = t._id;
    });

    //  STEP 8: Update packageTests
    const updateOps = [];

    for (const row of rows) {
      if (!row.packageTests) continue;

      const currentTestId = codeToIdMap[row.testCode];
      if (!currentTestId) continue;

      const packageCodes = (row.psplitCommaackageTests);

      const packageIds = packageCodes
        .map((code) => codeToIdMap[code])
        .filter(Boolean);

      if (packageIds.length) {
        updateOps.push(
          LabTestModel.updateOne(
            { _id: currentTestId },
            { $set: { packageTests: packageIds } },
            { session }
          )
        );
      }
    }

    await Promise.all(updateOps);

    return {
      inserted: insertedTests.length,
      skipped: rows.length - testsToInsert.length,
      data: insertedTests,
    };
  } catch (error) {
    throw Error(error.message || "Error uploading Lab Tests");
  }
};

export const getMasterSuggestions = async (req, res) => {
  try {
    const { type } = req.query;
    const SuggestionModel = getSuggestionsModel(MasterConn);

    const query = { isDeleted: false };
    if (type) {
      query.type = type;
    }

    const suggestions = await SuggestionModel.find(query).sort({ value: 1 }).lean();

    return res.status(200).json({
      success: true,
      data: suggestions,
    });
  } catch (error) {
    console.error("Error in getMasterSuggestions:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const getNotifications = async (req, res) => {
  try {
    const NotificationModel = MasterConn.model("Notification", NotificationSchema);
    const notifications = await NotificationModel.find()
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();

    res.json({
      success: true,
      data: notifications
    });
  } catch (error) {
    console.error("Error fetching notifications:", error);
    res.status(500).json({ success: false, message: "Error fetching notifications" });
  }
};

export const markNotificationsRead = async (req, res) => {
  try {
    const NotificationModel = MasterConn.model("Notification", NotificationSchema);
    await NotificationModel.updateMany({ isRead: false }, { $set: { isRead: true } });

    res.json({
      success: true,
      message: "Notifications marked as read"
    });
  } catch (error) {
    console.error("Error marking notifications as read:", error);
    res.status(500).json({ success: false, message: "Error marking notifications as read" });
  }
};

export const clearNotifications = async (req, res) => {
  try {
    const NotificationModel = MasterConn.model("Notification", NotificationSchema);
    // Delete notifications that are already read
    await NotificationModel.deleteMany({ isRead: true });

    res.json({
      success: true,
      message: "Read notifications cleared"
    });
  } catch (error) {
    console.error("Error clearing notifications:", error);
    res.status(500).json({ success: false, message: "Error clearing notifications" });
  }
};


export const getPatientByRole = async (req, res) => {
  try {
    const {
      hospitalId,
      branchId,
      page = 1,
      isExport,
      searchInput,
      startDate,
      endDate,
    } = req.query;

    const isExportMode = isExport === "true";
    const PAGE_LIMIT = 10;
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const skip = (pageNum - 1) * PAGE_LIMIT;

    // 1. Validate Hospital ID
    if (!hospitalId || !mongoose.isValidObjectId(hospitalId)) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id is required",
      });
    }

    // 2. Fetch Hospital Details
    const hospital = await HospitalModel.findById(hospitalId)
      .select("trimmedName")
      .lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // 3. Setup Multi-tenant Database Connections
    const conn = await getConnection(hospital.trimmedName);
    const BranchModel = getBranchModel(conn);
    const FilledFormsModel = getFilledFormsModel(conn);
    const PatientModel = getPatientModel(conn);
    const DoctorModel = getDoctorModel(conn);
    const DepartmentModel = getDepartmentModel(conn);

    let match = {
      isDeleted: false,
    };

    if (branchId && mongoose.isValidObjectId(branchId)) {
      match.branchId = branchId;
    }

    // 4. Safe Search Filter with Regex Special Character Escaping
    if (searchInput && searchInput.trim()) {
      const sanitizedSearch = searchInput.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      match.$or = [
        { patientName: { $regex: sanitizedSearch, $options: "i" } },
        { patientMobile: { $regex: sanitizedSearch, $options: "i" } },
      ];
    }

    // 5. Safe Date Validation Helper
    const isValidDateString = (dateStr) => {
      if (
        !dateStr ||
        typeof dateStr !== "string" ||
        dateStr === "undefined" ||
        dateStr === "null" ||
        dateStr === "[object Object]"
      ) {
        return false;
      }
      const d = new Date(dateStr);
      return !isNaN(d.getTime());
    };

    if (isValidDateString(startDate) || isValidDateString(endDate)) {
      match.createdAt = {};

      if (isValidDateString(startDate)) {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        match.createdAt.$gte = start;
      }

      if (isValidDateString(endDate)) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        match.createdAt.$lte = end;
      }
    }

    // 6. Build Query Pipeline
    let patientQuery = PatientModel.find(match)
      .populate({ path: "branchId", model: BranchModel, select: "name" })
      .populate({
        path: "lastVisit",
        model: FilledFormsModel,
        populate: [
          {
            path: "department",
            model: DepartmentModel,
            select: "name",
          },
          {
            path: "doctor",
            model: DoctorModel,
            select: "name",
          },
        ],
      })
      .sort({ createdAt: -1 });

    // Apply pagination only if not exporting
    if (!isExportMode) {
      patientQuery = patientQuery.skip(skip).limit(PAGE_LIMIT);
    }

    // 7. Execute Queries Concurrently
    const [patients, totalDocument] = await Promise.all([
      patientQuery.lean(),
      PatientModel.countDocuments(match),
    ]);

    return res.status(200).json({
      success: true,
      pagination: {
        totalDocument,
        page: pageNum,
        pageSize: isExportMode ? totalDocument : PAGE_LIMIT,
        totalPages: isExportMode ? 1 : Math.ceil(totalDocument / PAGE_LIMIT),
      },
      data: patients,
    });
  } catch (error) {
    console.error("Error fetching patients:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Internal Server Error",
    });
  }
};
export const singlePatientHistory = async (req, res) => {
  try {
    const {
      hospitalId,
      page,
      patientId,
      startDate,
      endDate,
      searchInput,
      isExport,
    } = req.query;

    const isExportMode = isExport === "true";

    const PAGE_LIMIT = 10;
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const skip = (pageNum - 1) * PAGE_LIMIT;

    // 1. Validate IDs
    if (
      !hospitalId ||
      !patientId ||
      !mongoose.isValidObjectId(hospitalId) ||
      !mongoose.isValidObjectId(patientId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id And Patient Id is required",
      });
    }

    // 2. Get Hospital
    const hospital = await HospitalModel.findById(hospitalId)
      .select("trimmedName")
      .lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // 3. Multi-tenant Connections
    const conn = await getConnection(hospital.trimmedName);
    const BranchModel = getBranchModel(conn);
    const FilledFormsModel = getFilledFormsModel(conn);
    const DoctorModel = getDoctorModel(conn);
    const DepartmentModel = getDepartmentModel(conn);
    const PatientModel = getPatientModel(conn);

    // 4. Base Match Stage
    let matchStage = {
      isDeleted: false,
      "formData.patientDetails": patientId,
    };

    // 5. Safe Date Filter
    const isValidDateString = (dateStr) => {
      if (
        !dateStr ||
        typeof dateStr !== "string" ||
        dateStr === "undefined" ||
        dateStr === "null" ||
        dateStr === "[object Object]"
      ) {
        return false;
      }
      const d = new Date(dateStr);
      return !isNaN(d.getTime());
    };

    if (isValidDateString(startDate) || isValidDateString(endDate)) {
      matchStage.createdAt = {};

      if (isValidDateString(startDate)) {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        matchStage.createdAt.$gte = start;
      }

      if (isValidDateString(endDate)) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        matchStage.createdAt.$lte = end;
      }
    }

    // 6. Safe Search Filter with Regex Escaping
    if (searchInput && searchInput.trim()) {
      const sanitizedSearch = searchInput.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      matchStage.$or = [
        { purpose: { $regex: sanitizedSearch, $options: "i" } },
      ];
    }

    // 7. Build Mongoose Query Pipeline
    let query = FilledFormsModel.find(matchStage)
      .select(
        "agentName formType gender callStatus purpose formData.appointmentSlot followupStatus createdAt formData.patientDetails formData.patientArrivalTime formData.remarks formData.surgeryName formData.healthPackageName formData.healthSchemeName formData.govertHealthSchemeName formData.nonGovtHealthSchemeName formData.reportName formData.referenceFrom formData.feedbackType formData.feedback"
      )
      .populate({
        path: "branchId",
        model: BranchModel,
        select: "name",
      })
      .populate({
        path: "doctor",
        model: DoctorModel,
        select: "name",
      })
      .populate({
        path: "department",
        model: DepartmentModel,
        select: "name",
      })
      .populate({
        path: "formData.patientDetails",
        model: PatientModel,
        select: "patientName patientMobile status patientAge category location gender",
      })
      .sort({ createdAt: -1 });

    // Apply pagination conditionally if NOT exporting
    if (!isExportMode) {
      query = query.skip(skip).limit(PAGE_LIMIT);
    }

    // 8. Execute Queries Concurrently
    const [forms, totalDocument] = await Promise.all([
      query.lean(),
      FilledFormsModel.countDocuments(matchStage),
    ]);

    return res.status(200).json({
      success: true,
      pagination: {
        totalDocument,
        page: pageNum,
        pageSize: isExportMode ? totalDocument : PAGE_LIMIT,
        totalPages: isExportMode ? 1 : Math.ceil(totalDocument / PAGE_LIMIT),
      },
      data: forms,
    });
  } catch (error) {
    console.error("Error fetching patient history:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Internal Server Error",
    });
  }
};


export const getPatientByNumber = async (req, res) => {
  try {
    const { hospitalId, branchId, patientMobile, selctedPatientId } = req.query;

    if (!patientMobile) {
      return res.status(400).json({
        success: false,
        message: "Patient Mobile Number is required",
      });
    }

    if (!selctedPatientId) {
      return res.status(400).json({
        success: false,
        message: "Patient Not Selected ",
      });
    }
    // Validate hospitalId
    if (!hospitalId || !branchId || !mongoose.isValidObjectId(hospitalId) || !mongoose.isValidObjectId(branchId)) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id and Branch Id are required",
      });
    }

    // Get hospital
    const hospital = await HospitalModel.findById(hospitalId)
      .select("trimmedName")
      .lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // Multi-tenant connection
    const conn = await getConnection(hospital.trimmedName);
    const PatientModel = getPatientModel(conn);
    const FilledFormsModel = getFilledFormsModel(conn);
    const DoctorModel = getDoctorModel(conn)
    const DepartmentModel = getDepartmentModel(conn)



    const [patient, patients] = await Promise.all([
      PatientModel.findById(selctedPatientId).select("patientName patientMobile status patientAge gender alternateMobile location category").lean(),
      PatientModel.find({ patientMobile }).select("_id").lean()
    ]);


    const patientIds = patients.map(p => p._id);

    if (!patients.length) {
      return res.status(404).json({
        success: false,
        message: "Patient not found",
      });
    }
    const latestVisits = await FilledFormsModel.find({
      "formData.patientDetails": { $in: patientIds },
      isDeleted: false,
    }).select("formType purpose")
      .populate(pop("doctor", DoctorModel, "name"))
      .populate(pop("department", DepartmentModel, "name"))
      // .populate(pop("formData.patientDetails", PatientModel, "patientName patientMobileNo patientStatus patientAge patientCategory patientlocation patientGender"))
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();

    return res.status(200).json({
      success: true,
      message: "Patient fetched successfully",
      data: patient,
      latestVisits: latestVisits || []


    });

  } catch (error) {
    console.error("Get Patient Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const getPatientCallHistoryByNumber = async (req, res) => {
  try {
    const { hospitalId, branchId, patientMobile } = req.query;

    if (!patientMobile) {
      return res.status(400).json({
        success: false,
        message: "Patient Mobile Number is required",
      });
    }

    // Validate hospitalId
    if (!hospitalId || !branchId || !mongoose.isValidObjectId(hospitalId) || !mongoose.isValidObjectId(branchId)) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id and Branch Id are required",
      });
    }

    // Get hospital
    const hospital = await HospitalModel.findById(hospitalId)
      .select("trimmedName")
      .lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // Multi-tenant connection
    const conn = await getConnection(hospital.trimmedName);
    const PatientModel = getPatientModel(conn);
    const FilledFormsModel = getFilledFormsModel(conn);
    const DoctorModel = getDoctorModel(conn)
    const DepartmentModel = getDepartmentModel(conn)

    const patients = await PatientModel.find({ patientMobile }).select("_id").lean();
    const patientIds = patients.map(p => p._id);

    if (!patients.length) {
      return res.status(404).json({
        success: false,
        message: "Patient not found",
      })


    }
    const latestVisits = await FilledFormsModel.find({
      "formData.patientDetails": { $in: patientIds },
      isDeleted: false,
    }).select("agentName formType gender callStatus purpose formData.appointmentSlot  followupStatus createdAt formData.patientDetails formData.patientArrivalTime formData.remarks formData.surgeryName formData.healthPackageName formData.healthSchemeName formData.govertHealthSchemeName formData.nonGovtHealthSchemeName formData.reportName formData.referenceFrom formData.feedbackType formData.feedback")
      .populate(pop("doctor", DoctorModel, "name"))
      .populate(pop("department", DepartmentModel, "name"))
      // .populate(pop("formData.patientDetails", PatientModel, "patientName patientMobileNo patientStatus patientAge patientCategory patientlocation patientGender"))
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    return res.status(200).json({
      success: true,
      message: "Patient fetched successfully",
      data: latestVisits || []


    });

  } catch (error) {
    console.error("Get Patient Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};
export const getRegisteredPatientsByNumber = async (req, res) => {
  try {
    const { hospitalId, branchId, patientMobile } = req.query;

    // Validate patientMobile
    if (!patientMobile) {
      return res.status(400).json({
        success: false,
        message: "Patient mobile number is required",
      });
    }

    // Validate hospitalId and branchId
    if (
      !hospitalId ||
      !branchId ||
      !mongoose.isValidObjectId(hospitalId) ||
      !mongoose.isValidObjectId(branchId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id and Branch Id are required",
      });
    }

    // Get hospital details
    const hospital = await HospitalModel.findById(hospitalId)
      .select("trimmedName")
      .lean();

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // Establish multi-tenant database connection
    const conn = await getConnection(hospital.trimmedName);
    const PatientModel = getPatientModel(conn);

    // Query single patient by mobile number
    const patient = await PatientModel.find({
      patientMobile,
      branchId: new mongoose.Types.ObjectId(branchId),
      isDeleted: false,
    })
      .select("patientName patientAge gender")
      .lean();

    if (!patient) {
      return res.status(404).json({
        success: false,
        message: "Patient not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Patient fetched successfully",
      data: patient,
    });
  } catch (error) {
    console.error("Get Patient Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};
export const getDoctorAppointment = async (req, res) => {
  try {
    const {
      hospitalId,
      branchId,

      dateFilter = "today",
      page = 1,
      limit = 20,
    } = req.query;

    // Validate ids
    const doctorId = req.user.id
    if (
      !hospitalId ||
      !doctorId ||
      !mongoose.isValidObjectId(hospitalId) ||
      !mongoose.isValidObjectId(doctorId)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Valid Hospital Id, Branch Id and Doctor Id are required",
      });
    }


    const [profile, hospital] = await Promise.all([
      AdminAndAgentModel.findById(doctorId).select("refId").lean(),
      HospitalModel.findById(hospitalId)
        .select("trimmedName")
        .lean()

    ])


    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    if (!profile || !profile?.refId) {
      return res.status(404).json({
        success: false,
        message: "Profile not found",
      });
    }

    // Multi tenant DB connection
    const conn = await getConnection(hospital.trimmedName);

    // Model
    const FilledFormsModel = getFilledFormsModel(conn);
    const PatientModel = getPatientModel(conn);

    const start = Date.now();

    const query = {
      doctor: profile?.refId,
      // branchId,
      // appointmentStatus: "pending",
    };

    const today = new Date();
    today.setHours(0, 0, 0, 0);


    switch (dateFilter) {
      case "today": {
        const tomorrow = new Date(today);
        tomorrow.setDate(today.getDate() + 1);

        query["formData.dateTime"] = {
          $gte: today,
          $lt: tomorrow,
        };
        break;
      }

      case "tomorrow": {
        const tomorrow = new Date(today);
        tomorrow.setDate(today.getDate() + 1);

        const dayAfterTomorrow = new Date(today);
        dayAfterTomorrow.setDate(today.getDate() + 2);

        query["formData.dateTime"] = {
          $gte: tomorrow,
          $lt: dayAfterTomorrow,
        };
        break;
      }

      case "next3": {
        const next3Days = new Date(today);
        next3Days.setDate(today.getDate() + 3);

        query["formData.dateTime"] = {
          $gte: today,
          $lte: next3Days,
        };
        break;
      }

      case "next7": {
        const next7Days = new Date(today);
        next7Days.setDate(today.getDate() + 7);

        query["formData.dateTime"] = {
          $gte: today,
          $lte: next7Days,
        };
        break;
      }

      case "all": {
        query["formData.dateTime"] = {
          $gte: today,
        };
        break;
      }

      default:
        break;
    }


    const pageNumber = Number(page);
    const limitNumber = Number(limit);
    const skip = (pageNumber - 1) * limitNumber;



    const [data, recentConsultations, total] = await Promise.all([
      FilledFormsModel.find(query)
        .populate({ model: PatientModel, path: "formData.patientDetails", select: "patientName status category patientAge gender" })
        .select("formData.patientDetails formData.appointmentSlot formData.dateTime formData.remarks formData.status createdAt")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNumber)
        .lean(),

      FilledFormsModel.find({ doctor: profile?.refId, "formData.status": "completed" })
        .populate({ model: PatientModel, path: "formData.patientDetails", select: "patientName status category patientAge gender" })
        .select("formData.patientDetails formData.appointmentSlot formData.dateTime formData.remarks  formData.status createdAt")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNumber)
        .lean(),

      FilledFormsModel.countDocuments(query),
    ]);

    const end = Date.now();

    return res.status(200).json({
      success: true,
      executionTime: `${end - start} ms`,

      data,
      recentConsultations,

      pagination: {
        page: pageNumber,
        limit: limitNumber,
        total,
        totalPages: Math.ceil(total / limitNumber),
        hasNextPage:
          skip + data.length < total,
      },
    });


  } catch (error) {
    console.error(
      "Get Doctor Appointment Error:",
      error
    );


    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });


  }
};

export const getPastDoctorAppointments = async (req, res) => {
  try {
    const {
      hospitalId,
      branchId,

      page = 1,
      limit = 10,
    } = req.query;

    // Validate ids
    const doctorId = req.user.id
    if (
      !hospitalId ||
      !branchId ||
      !doctorId ||
      !mongoose.isValidObjectId(hospitalId) ||
      !mongoose.isValidObjectId(branchId) ||
      !mongoose.isValidObjectId(doctorId)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Valid Hospital Id, Branch Id and Doctor Id are required",
      });
    }



    const [profile, hospital] = await Promise.all([
      AdminAndAgentModel.findById(doctorId).select("refId").lean(),
      HospitalModel.findById(hospitalId)
        .select("trimmedName")
        .lean()

    ])


    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    if (!profile || !profile?.refId) {
      return res.status(404).json({
        success: false,
        message: "Profile not found",
      });
    }

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // Multi tenant connection
    const conn = await getConnection(hospital.trimmedName);

    // Model
    const FilledFormsModel = getFilledFormsModel(conn);
    const PatientModel = getPatientModel(conn)

    // Pagination
    const pageNumber = Math.max(parseInt(page) || 1, 1);
    const limitNumber = Math.max(parseInt(limit) || 10, 1);
    const skip = (pageNumber - 1) * limitNumber;


    // Query
    const query = {
      doctor: profile?.refId,
      branchId
    };

    // Count
    const total = await FilledFormsModel.countDocuments(query);

    //console.log("query", query);

    // Data
    const data = await FilledFormsModel.find(query)
      .populate({ model: PatientModel, path: "formData.patientDetails", select: "patientName status category patientAge gender" })
      .select("formData.patientDetails formData.appointmentSlot formData.dateTime  formData.status formData.remarks createdAt")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNumber)
      .lean();

    const end = Date.now();

    return res.status(200).json({
      success: true,
      message: "Past appointments fetched successfully",

      pagination: {
        total,
        page: pageNumber,
        limit: limitNumber,
        totalPages: Math.ceil(total / limitNumber),
        hasNextPage: pageNumber * limitNumber < total,
        hasPrevPage: pageNumber > 1,
      },

      data,
    });
  } catch (error) {
    console.error(
      "Get Past Doctor Appointments Error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const getDoctorDashboardStats = async (req, res) => {
  try {
    const { hospitalId, branchId } = req.query;
    const doctorId = req.user.id;

    if (
      !hospitalId ||
      !doctorId ||
      !mongoose.isValidObjectId(hospitalId) ||
      !mongoose.isValidObjectId(doctorId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id, Branch Id and Doctor Id are required",
      });
    }

    const [profile, hospital] = await Promise.all([
      AdminAndAgentModel.findById(doctorId).select("refId").lean(),
      HospitalModel.findById(hospitalId).select("trimmedName").lean(),
    ]);

    if (!hospital || !profile?.refId) {
      return res.status(404).json({
        success: false,
        message: "Hospital or Doctor profile not found",
      });
    }

    const conn = await getConnection(hospital.trimmedName);
    const FilledFormsModel = getFilledFormsModel(conn);
    const docRefId = profile.refId;

    // --- DATE RANGES ---
    // 1. Today Range
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    // 2. Same Day Last Week Range (7 Days Ago)
    const startOfLastWeekDay = new Date(startOfToday);
    startOfLastWeekDay.setDate(startOfLastWeekDay.getDate() - 7);

    const endOfLastWeekDay = new Date(endOfToday);
    endOfLastWeekDay.setDate(endOfLastWeekDay.getDate() - 7);

    // 3. Cutoff Date 7 Days Ago (For overall snapshot counts like total patients till last week)
    const sevenDaysAgoCutoff = new Date(endOfToday);
    sevenDaysAgoCutoff.setDate(sevenDaysAgoCutoff.getDate() - 7);

    // --- PARALLEL QUERIES ---
    const [
      // 1. Today's Appointments & Last Week's Same Day Appointments
      todayAppointments,
      lastWeekTodayAppointments,

      // 2. Current Pending vs Pending Created Till Last Week
      pendingConsultations,
      lastWeekPendingConsultations,

      // 3. Current Total Unique Patients vs Patients Till Last Week
      currentTotalPatients,
      lastWeekTotalPatients,

      // Other metrics
      emergencyAlerts,
      // completedConsultations,
      // totalAllAppointments,
    ] = await Promise.all([
      // Appointments Today
      FilledFormsModel.countDocuments({
        doctor: docRefId,
        branchId,
        createdAt: { $gte: startOfToday, $lte: endOfToday },
      }),
      // Appointments Same Day Last Week
      FilledFormsModel.countDocuments({
        doctor: docRefId,
        branchId,
        createdAt: { $gte: startOfLastWeekDay, $lte: endOfLastWeekDay },
      }),

      // Current Pending Consultations
      FilledFormsModel.countDocuments({
        doctor: docRefId,
        branchId,
        "formData.status": "pending",
      }),
      // Pending Consultations (Filter till 7 days ago)
      FilledFormsModel.countDocuments({
        doctor: docRefId,
        branchId,
        "formData.status": "pending",
        createdAt: { $lte: sevenDaysAgoCutoff },
      }),

      // Total Unique Patients Now
      FilledFormsModel.distinct("formData.patientDetails", {
        doctor: docRefId,
        branchId,
      }),
      // Total Unique Patients Till 7 Days Ago
      FilledFormsModel.distinct("formData.patientDetails", {
        doctor: docRefId,
        branchId,
        createdAt: { $lte: sevenDaysAgoCutoff },
      }),

      // Emergency Alerts
      // FilledFormsModel.countDocuments({
      //   doctor: docRefId,
      //   branchId,
      //   "formData.isEmergency": true,
      // }),

      // Completed
      // FilledFormsModel.countDocuments({
      //   doctor: docRefId,
      //   branchId,
      //   "formData.status": "completed",
      // }),

      // // Total All
      // FilledFormsModel.countDocuments({
      //   doctor: docRefId,
      //   branchId,
      // }),
    ]);

    // --- TREND HELPER FUNCTION ---
    const calculateTrend = (current, previous) => {
      if (previous === 0) return current > 0 ? 100 : 0;
      return Math.round(((current - previous) / previous) * 100);
    };

    // Calculate Trends
    const appointmentsTrend = calculateTrend(todayAppointments, lastWeekTodayAppointments);
    const pendingTrend = calculateTrend(pendingConsultations, lastWeekPendingConsultations);
    const totalPatientsCount = currentTotalPatients.length;
    const lastWeekPatientsCount = lastWeekTotalPatients.length;
    const patientsTrend = calculateTrend(totalPatientsCount, lastWeekPatientsCount);

    // const consultationRate =
    //   totalAllAppointments > 0
    //     ? Math.round((completedConsultations / totalAllAppointments) * 100)
    //     : 0;

    const stats = {
      todayAppointments: {
        value: todayAppointments,
        trend: appointmentsTrend, // e.g., +12
      },
      pendingConsultations: {
        value: pendingConsultations,
        trend: pendingTrend, // e.g., -5
      },
      totalPatients: {
        value: totalPatientsCount,
        trend: patientsTrend, // e.g., +18
      },
      // emergencyAlerts,
      averageRating: 4.7,
      // consultationRate,
    };

    return res.status(200).json({
      success: true,
      message: "Doctor stats fetched successfully",
      data: stats,
    });
  } catch (error) {
    console.error("Get Doctor Dashboard Stats Error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};
export const addHospitalIpAddresses = async (req, res) => {
  try {
    const { hospitalId } = req.query;
    const { ipAddresses } = req.body; // Expects array of [{ ip, type, description }]


    if (
      !hospitalId ||
      !mongoose.isValidObjectId(hospitalId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id are required",
      });
    }


    // 1. Validation for payload structure
    if (!Array.isArray(ipAddresses) || ipAddresses.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid non-empty array of IP addresses.",
      });
    }

    // 2. Fetch hospital
    const hospital = await HospitalModel({ _id: hospitalId, isDeleted: false });

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    // 3. Extract existing IPs to prevent duplicates
    const existingIps = new Set(hospital.ipAddresses.map((item) => item.ip));
    const duplicates = [];
    const newIpsToPush = [];

    for (const item of ipAddresses) {
      if (!item.ip) {
        return res.status(400).json({
          success: false,
          message: "Each IP entry must contain an 'ip' field.",
        });
      }

      const cleanIp = item.ip.trim();

      if (existingIps.has(cleanIp)) {
        duplicates.push(cleanIp);
      } else {
        existingIps.add(cleanIp); // Avoid duplicates within the same batch payload
        newIpsToPush.push({
          ip: cleanIp,
          type: item.type || "PUBLIC",
          description: item.description?.trim() || "",
          addedAt: new Date(),
        });
      }
    }

    // If all submitted IPs were already present
    if (newIpsToPush.length === 0) {
      return res.status(400).json({
        success: false,
        message: `IP address(es) already exist for this hospital: ${duplicates.join(", ")}`,
      });
    }

    // 4. Update Database
    const updatedHospital = await HospitalModel.findByIdAndUpdate(
      hospitalId,
      { $push: { ipAddresses: { $each: newIpsToPush } } },
      { new: true, runValidators: true }
    );

    return res.status(200).json({
      success: true,
      message: `${newIpsToPush.length} IP address(es) added successfully.`,
      warning: duplicates.length > 0 ? `Skipped duplicates: ${duplicates.join(", ")}` : undefined,
      data: updatedHospital,
    });
  } catch (error) {
    console.error("Error adding IP address:", error);
    return res.status(500).json({
      success: false,
      message: "Server error while adding IP address",
      error: error.message,
    });
  }
};
export const removeHospitalIpAddress = async (req, res) => {
  try {
    const { hospitalId, ipId } = req.query;


    if (
      !hospitalId ||
      !mongoose.isValidObjectId(hospitalId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid Hospital Id are required",
      });
    }
    const hospital = await HospitalModel.findByIdAndUpdate(
      hospitalId,
      { $pull: { ipAddresses: { _id: ipId } } },
      { new: true }
    );

    if (!hospital) {
      return res.status(404).json({
        success: false,
        message: "Hospital not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "IP address removed successfully",
      data: hospital.ipAddresses,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error deleting IP address",
      error: error.message,
    });
  }
};