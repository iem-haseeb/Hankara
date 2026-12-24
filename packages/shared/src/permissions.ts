/** Roles a person can hold inside one school. A person may hold several. */
export const ROLES = [
  'PROPRIETOR', 'HEADTEACHER', 'ADMINISTRATOR', 'ACCOUNTS_OFFICER', 'TEACHER', 'HR_OFFICER',
  'STOREKEEPER', 'TRANSPORT_OFFICER', 'DRIVER', 'CATERER', 'SAFEGUARDING_LEAD', 'TIMETABLE_OFFICER', 'PARENT', 'STUDENT',
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  PROPRIETOR: 'Proprietor',
  HEADTEACHER: 'Headteacher',
  ADMINISTRATOR: 'Administrator',
  ACCOUNTS_OFFICER: 'Accounts Officer',
  TEACHER: 'Teacher',
  HR_OFFICER: 'HR Officer',
  STOREKEEPER: 'Storekeeper',
  TRANSPORT_OFFICER: 'Transport Officer',
  DRIVER: 'Driver / Escort',
  CATERER: 'Caterer',
  SAFEGUARDING_LEAD: 'Safeguarding Lead',
  TIMETABLE_OFFICER: 'Timetable Officer',
  PARENT: 'Parent',
  STUDENT: 'Student',
};

type PermissionInfo = { group: string; label: string; /** False until the module that uses it ships. */ live: boolean };

export const PERMISSIONS = {
  'school.view': { group: 'School', label: 'View school set-up', live: true },
  'school.manage': { group: 'School', label: 'Change the school profile', live: true },
  'academics.manage': { group: 'School', label: 'Manage years, terms, classes, subjects, departments and holidays', live: true },
  'timetable.manage': { group: 'School', label: 'Change every timetable, the school day and exams', live: true },
  'timetable.own': { group: 'School', label: 'Change the timetable of the classes they are class teacher of', live: true },
  'branding.manage': { group: 'School', label: 'Change branding', live: true },
  'security.manage': { group: 'School', label: 'Set sign-in and session rules', live: true },
  'audit.view': { group: 'School', label: 'View the activity log', live: true },
  'users.view': { group: 'People', label: 'View user accounts', live: true },
  'users.manage': { group: 'People', label: 'Invite, change and deactivate users', live: true },
  'students.view.all': { group: 'Students', label: 'View all students', live: true },
  'students.view.assigned': { group: 'Students', label: 'View students in assigned classes', live: true },
  'students.view.children': { group: 'Students', label: 'View own linked children', live: true },
  'students.view.self': { group: 'Students', label: 'View own student page, do homework and quizzes, ask to join activities', live: true },
  'students.manage': { group: 'Students', label: 'Register, import, change and move students, link parents, and open approved report cards', live: true },
  'students.export': { group: 'Students', label: 'Download student lists', live: true },
  'students.medical.view': { group: 'Students', label: 'View medical information', live: true },
  'students.medical.manage': { group: 'Students', label: 'Change medical information', live: true },
  'students.documents.view': { group: 'Students', label: 'View students’ documents', live: true },
  'students.documents.manage': { group: 'Students', label: 'Add, change and remove students’ documents', live: true },
  'safeguarding.view': { group: 'Students', label: 'View safeguarding concerns', live: false },
  'fees.view': { group: 'Finance', label: 'View students’ fees and payments', live: true },
  'fees.manage': { group: 'Finance', label: 'Bill classes, add charges, record payments and send reminders', live: true },
  'fees.setup': { group: 'Finance', label: 'Set class fees, due dates, discounts and reminders, and cancel charges', live: true },
  'fees.approve': { group: 'Finance', label: 'Cancel payments and their receipts', live: true },
  'vouchers.create': { group: 'Finance', label: 'Ask for payment vouchers, and see money spent', live: true },
  'vouchers.approve': { group: 'Finance', label: 'Approve, decline and cancel payment vouchers', live: true },
  'vouchers.pay': { group: 'Finance', label: 'Record that an approved voucher was paid, and set the kinds of spending', live: true },
  'payroll.manage': { group: 'Finance', label: 'View and run payroll', live: false },
  'staff.view': { group: 'Staff', label: 'View staff records and staff attendance', live: true },
  'staff.manage': { group: 'Staff', label: 'Change staff records and staff attendance', live: true },
  'leave.approve': { group: 'Staff', label: 'Approve leave', live: false },
  'learning.teach': { group: 'Learning', label: 'Set lessons, homework and quizzes, and mark work, in own classes', live: true },
  'learning.view.all': { group: 'Learning', label: 'See lessons, homework and marks in every class', live: true },
  'activities.manage': { group: 'Activities', label: 'Run activities and approval requests for the whole school', live: true },
  'activities.run': { group: 'Activities', label: 'Run activities and approval requests for own classes', live: true },
  'announcements.send': { group: 'Activities', label: 'Send announcements to families and staff', live: true },
  'requests.answer': { group: 'Activities', label: 'Answer requests from families: teachers for their own class, the office for everyone', live: true },
  'attendance.record': { group: 'Daily work', label: 'Mark the register: teachers for their own class, the Headteacher for any', live: true },
  'attendance.view.all': { group: 'Daily work', label: 'View attendance for all classes', live: true },
  'results.record': { group: 'Daily work', label: 'Enter marks and report comments: teachers for their own classes, the Headteacher for any', live: true },
  'results.approve': { group: 'Daily work', label: 'Approve results, publish report cards and set grading', live: true },
  'inventory.view': { group: 'Operations', label: 'See stock, orders and what is running low', live: true },
  'inventory.manage': { group: 'Operations', label: 'Change stock, suppliers and orders', live: true },
  'inventory.approve': { group: 'Operations', label: 'Approve purchase orders', live: true },
  'transport.manage': { group: 'Operations', label: 'Manage buses, routes and who rides on them', live: true },
  'transport.view': { group: 'Operations', label: 'See buses, trips and where each child is', live: true },
  'transport.drive': { group: 'Operations', label: 'Run trips on their own route in Driver mode', live: true },
  'feeding.manage': { group: 'Operations', label: 'Manage meals and dietary flags', live: false },
} as const satisfies Record<string, PermissionInfo>;
export type Permission = keyof typeof PERMISSIONS;

/**
 * Proposed matrix. Highcrest must approve it in writing before go-live.
 * Payroll is Proprietor-only and safeguarding is limited to the Safeguarding Lead, per the Feature Specification.
 */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  PROPRIETOR: [
    'school.view', 'school.manage', 'branding.manage', 'security.manage', 'academics.manage', 'audit.view', 'users.view', 'users.manage',
    'students.view.all', 'students.manage', 'students.export', 'students.medical.view', 'students.medical.manage', 'fees.view', 'fees.manage', 'fees.setup', 'fees.approve',
    'vouchers.create', 'vouchers.approve', 'vouchers.pay', 'payroll.manage', 'staff.view', 'staff.manage', 'leave.approve', 'learning.view.all',
    'students.documents.view', 'students.documents.manage', 'activities.manage',
    'attendance.view.all', 'results.approve', 'inventory.view', 'inventory.manage', 'inventory.approve', 'transport.manage', 'transport.view', 'feeding.manage', 'timetable.manage', 'requests.answer', 'announcements.send',
  ],
  HEADTEACHER: [
    'school.view', 'academics.manage', 'users.view', 'students.view.all', 'students.export', 'students.medical.view',
    'staff.view', 'leave.approve', 'learning.view.all', 'attendance.record', 'attendance.view.all', 'results.record', 'results.approve',
    'students.documents.view', 'activities.manage', 'timetable.manage', 'requests.answer', 'announcements.send', 'transport.view',
  ],
  ADMINISTRATOR: [
    'school.view', 'academics.manage', 'users.view', 'users.manage', 'students.view.all', 'students.manage', 'students.export',
    'students.medical.view', 'students.medical.manage', 'attendance.view.all', 'fees.view', 'fees.manage', 'fees.setup', 'vouchers.create',
    'students.documents.view', 'students.documents.manage', 'activities.manage', 'timetable.manage', 'requests.answer', 'announcements.send', 'transport.view', 'inventory.view',
  ],
  ACCOUNTS_OFFICER: ['school.view', 'students.view.all', 'fees.view', 'fees.manage', 'vouchers.create', 'vouchers.pay'],
  TEACHER: ['school.view', 'students.view.assigned', 'learning.teach', 'activities.run', 'attendance.record', 'results.record', 'timetable.own', 'requests.answer'],
  HR_OFFICER: ['school.view', 'users.view', 'staff.view', 'staff.manage', 'leave.approve'],
  STOREKEEPER: ['school.view', 'inventory.view', 'inventory.manage'],
  TRANSPORT_OFFICER: ['school.view', 'transport.manage', 'transport.view'],
  DRIVER: ['transport.drive'],
  CATERER: ['feeding.manage'],
  SAFEGUARDING_LEAD: ['school.view', 'students.view.all', 'students.medical.view', 'safeguarding.view'],
  TIMETABLE_OFFICER: ['school.view', 'timetable.manage'],
  PARENT: ['students.view.children'],
  STUDENT: ['students.view.self'],
};

/** Roles that must use two-step sign-in. */
export const MFA_ROLES: readonly Role[] = [
  'PROPRIETOR', 'HEADTEACHER', 'ADMINISTRATOR', 'ACCOUNTS_OFFICER', 'HR_OFFICER', 'SAFEGUARDING_LEAD',
];

/** Which roles each role may hand out. Stops an administrator promoting themselves or others above their level. */
const GRANTABLE: Partial<Record<Role, readonly Role[]>> = {
  // Student accounts belong to one student record, so they are made on the student's page and never by invitation.
  PROPRIETOR: ROLES.filter((r) => r !== 'STUDENT'),
  ADMINISTRATOR: ['TEACHER', 'STOREKEEPER', 'TRANSPORT_OFFICER', 'DRIVER', 'CATERER', 'TIMETABLE_OFFICER', 'PARENT'],
};

export function permissionsFor(roles: readonly Role[]): Permission[] {
  return [...new Set(roles.flatMap((r) => ROLE_PERMISSIONS[r]))];
}
export function requiresMfa(roles: readonly Role[]): boolean {
  return roles.some((r) => MFA_ROLES.includes(r));
}
export function grantableRoles(roles: readonly Role[]): Role[] {
  return ROLES.filter((r) => roles.some((own) => GRANTABLE[own]?.includes(r)));
}
/** You may manage someone only if you could have granted every role they hold. */
export function canManageRoles(actor: readonly Role[], target: readonly Role[]): boolean {
  const allowed = grantableRoles(actor);
  return allowed.length > 0 && target.every((r) => allowed.includes(r));
}
