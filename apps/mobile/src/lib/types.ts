/**
 * What the mobile API answers (the web DAL's return types, with dates as ISO strings over
 * JSON). Only the fields the app shows are listed.
 */
export type PunchType = "check_in" | "check_out" | "break_start" | "break_end";

export type Dashboard = {
  today: string;
  attendance: { status: string; firstIn: string | null; lastOut: string | null; lateMinutes: number } | null;
  pendingRequests: number;
  expiringDocuments: { id: string; title: string; categoryAr: string; categoryEn: string; expiryDate: string }[];
};

export type PunchEvent = {
  id: string;
  type: PunchType;
  at: string;
  method: string;
  outOfFence: boolean;
  review: "pending" | "accepted" | null;
  voided: boolean;
};

export type Day = {
  date: string;
  status: string | null;
  workedMinutes: number;
  lateMinutes: number;
  firstIn: string | null;
  lastOut: string | null;
  locked: boolean;
  events: PunchEvent[];
};

export type Today = {
  today: string;
  days: Day[];
  settings: { allowedMethods: ("web" | "mobile_gps" | "qr_kiosk")[] } | null;
};

export type PunchResult =
  | { status: "recorded"; type: PunchType; at: string; flagged: boolean }
  | { status: "duplicate"; type: PunchType; at: string };

export type Correction = {
  id: string;
  workDate: string;
  reason: string;
  status: string;
  createdAt: string;
};

export type LeaveBalance = {
  leaveTypeId: string;
  nameAr: string;
  nameEn: string;
  unit: "day" | "half_day" | "hour";
  usesBalance: boolean;
  balance: number;
  pending: number;
  available: number;
  taken: number;
};

export type LeaveType = {
  id: string;
  nameAr: string;
  nameEn: string;
  unit: "day" | "half_day" | "hour";
  usesBalance: boolean;
  requiresAttachment: boolean;
  maxPerRequest: number | null;
};

export type LeaveRequest = {
  id: string;
  typeNameAr: string;
  typeNameEn: string;
  unit: "day" | "half_day" | "hour";
  startDate: string;
  endDate: string;
  amount: number;
  status: string;
  cancellationPending: boolean;
};

export type CalendarEntry = {
  requestId: string;
  nameAr: string;
  nameEn: string;
  typeNameAr: string;
  typeNameEn: string;
  startDate: string;
  endDate: string;
  status: "pending" | "approved";
};

export type Payslip = { id: string; period: string; runType: string; net: string; hasPdf: boolean };

export type DocumentItem = {
  id: string;
  title: string;
  category: { nameAr: string; nameEn: string };
  expiryDate: string | null;
  status: string;
  requestNote: string | null;
  current: { versionId: string; fileName: string } | null;
};
export type Documents = { items: DocumentItem[] };

export type FormField = {
  key: string;
  kind: "text" | "textarea" | "date" | "number" | "select";
  labelAr: string;
  labelEn: string;
  required: boolean;
  options?: { value: string; labelAr: string; labelEn: string }[];
};
export type HrRequestType = {
  id: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  formSchema: { fields: FormField[] };
};
export type HrRequest = {
  id: string;
  typeNameAr: string;
  typeNameEn: string;
  status: string;
  createdAt: string;
};

export type Loan = {
  id: string;
  typeNameAr: string;
  typeNameEn: string;
  kind: "loan" | "advance";
  principal: string;
  outstanding: string;
  installmentCount: number;
  status: string;
  createdAt: string;
};
export type LoanOptions = {
  types: {
    id: string;
    kind: "loan" | "advance";
    nameAr: string;
    nameEn: string;
    maxAmount: string | null;
    maxInstallments: number;
    capPolicy: "block" | "allow_with_consent";
  }[];
  earliestPeriod: string;
};

export type Task = {
  taskId: string;
  instanceId: string;
  subjectType: string;
  requesterName: string;
  createdAt: string;
  dueAt: string | null;
  onBehalfOfName: string | null;
};
export type Instance = {
  id: string;
  subjectType: string;
  status: string;
  requesterName: string;
  createdAt: string;
  stepCount: number;
  currentStep: number;
  myOpenTaskId: string | null;
  timeline: { id: string; action: string; actorName: string | null; comment: string | null; at: string }[];
  details: { label: string; value: string | null; kind: "text" | "date" | "key" }[];
};

type Person = { employeeId: string; nameAr: string; nameEn: string };
export type Team = {
  today: string;
  size: number;
  attendance: { present: number; late: number; absent: number; notIn: number; onLeave: number } | null;
  onLeaveToday: (Person & { typeAr: string; typeEn: string })[];
  pendingApprovals: number;
  upcomingLeave: (Person & { typeAr: string; typeEn: string; startDate: string; endDate: string })[];
};

export type NotificationItem = {
  id: string;
  eventCode: string;
  params: Record<string, string | number>;
  linkPath: string | null;
  readAt: string | null;
  createdAt: string;
};
export type Notifications = { items: NotificationItem[]; hasMore: boolean };

export type Preference = {
  category: string;
  channels: Record<"email" | "push", { enabled: boolean; mandatory: boolean }>;
};

export type Announcement = {
  id: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  publishAt: string;
  requiresAck: boolean;
  acked: boolean;
};

export type Upload = { fileId: string; uploadUrl: string };
