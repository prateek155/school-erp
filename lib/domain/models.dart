class ModuleInfo {
  const ModuleInfo({
    required this.key,
    required this.name,
    required this.description,
    required this.available,
    this.requiredModule = false,
  });

  final String key;
  final String name;
  final String description;
  final bool available;
  final bool requiredModule;
}

const List<ModuleInfo> kModules = [
  ModuleInfo(key: 'core', name: 'Core school records', description: 'Students, guardians, teachers, classes, admissions and the school calendar.', available: true, requiredModule: true),
  ModuleInfo(key: 'attendance', name: 'Attendance', description: 'Daily class registers, oversight and attendance history for families.', available: true),
  ModuleInfo(key: 'face_attendance', name: 'Staff face attendance', description: 'Optional teacher face enrolment and check-in through a paired school camera kiosk.', available: true),
  ModuleInfo(key: 'timetable', name: 'Timetable', description: 'Weekly class timetables for staff, students and parents.', available: true),
  ModuleInfo(key: 'exams', name: 'Exams and results', description: 'Exam schedule, marks entry, grading and report cards.', available: true),
  ModuleInfo(key: 'fees', name: 'Fees and payment tracking', description: 'Invoices, recorded payments, balances and receipts.', available: true),
  ModuleInfo(key: 'homework', name: 'Homework and learning materials', description: 'Homework set by teachers and shown to students and parents.', available: true),
  ModuleInfo(key: 'communication', name: 'Communication and announcements', description: 'School notices and requests between families and the school.', available: true),
  ModuleInfo(key: 'transport', name: 'Transport', description: 'Routes, stops and bus allocation.', available: false),
  ModuleInfo(key: 'library', name: 'Library', description: 'Catalogue, issue and return.', available: false),
  ModuleInfo(key: 'hr', name: 'Staff HR and payroll', description: 'Payroll, service records and a full leave ledger.', available: false),
  ModuleInfo(key: 'inventory', name: 'Inventory', description: 'Stock, purchases and asset tracking.', available: false),
  ModuleInfo(key: 'hostel', name: 'Hostel', description: 'Rooms, allocation and hostel attendance.', available: false),
  ModuleInfo(key: 'reports', name: 'Custom reports', description: 'Build and save custom reports.', available: false),
];

ModuleInfo moduleInfo(String key) =>
    kModules.firstWhere((m) => m.key == key, orElse: () => kModules.first);

const List<({String value, String label})> kLocaleOptions = [
  (value: 'en-IN', label: 'English (India)'),
  (value: 'en-GB', label: 'English (United Kingdom)'),
  (value: 'en-US', label: 'English (United States)'),
];

const List<({String value, String label})> kCurrencyOptions = [
  (value: 'INR', label: 'Indian rupee (INR)'),
  (value: 'USD', label: 'US dollar (USD)'),
  (value: 'GBP', label: 'Pound sterling (GBP)'),
  (value: 'AED', label: 'UAE dirham (AED)'),
];

class UserModel {
  UserModel({
    required this.id,
    required this.schoolId,
    required this.role,
    required this.name,
    required this.email,
    required this.active,
    required this.loginId,
    this.mustChangePassword = false,
    this.passwordChangedAt,
    this.teacherId,
    this.studentId,
    this.guardianId,
    this.extraClassIds = const [],
  });

  final String id;
  final String? schoolId;
  final String role;
  final String name;
  final String email;
  final bool active;
  final String loginId;
  final bool mustChangePassword;
  final String? passwordChangedAt;
  final String? teacherId;
  final String? studentId;
  final String? guardianId;
  final List<String> extraClassIds;

  factory UserModel.fromJson(Map<String, dynamic> j) => UserModel(
        id: j['id'] as String? ?? '',
        schoolId: j['schoolId'] as String?,
        role: j['role'] as String? ?? '',
        name: j['name'] as String? ?? '',
        email: j['email'] as String? ?? '',
        active: j['active'] as bool? ?? true,
        loginId: j['loginId'] as String? ?? '',
        mustChangePassword: j['mustChangePassword'] as bool? ?? false,
        passwordChangedAt: j['passwordChangedAt'] as String?,
        teacherId: j['teacherId'] as String?,
        studentId: j['studentId'] as String?,
        guardianId: j['guardianId'] as String?,
        extraClassIds: ((j['extraClassIds'] as List<dynamic>?) ?? []).map((e) => e.toString()).toList(),
      );
}

class SchoolModel {
  SchoolModel({
    required this.id,
    required this.name,
    required this.code,
    required this.city,
    required this.address,
    required this.phone,
    required this.email,
    required this.principal,
    required this.status,
    required this.modules,
    required this.settings,
    required this.calendarEditors,
    required this.createdAt,
    this.subscription,
    this.logo,
  });

  final String id;
  final String name;
  final String code;
  final String city;
  final String address;
  final String phone;
  final String email;
  final String principal;
  final String status;
  final List<String> modules;
  final Map<String, dynamic> settings;
  final Map<String, String?> calendarEditors;
  final String createdAt;
  final Map<String, dynamic>? subscription;
  final String? logo;

  bool hasModule(String key) => key == 'core' || modules.contains(key);
  bool get studentsCanSeeFees => settings['studentsCanSeeFees'] == true;
  String get locale => (settings['locale'] as String?) ?? 'en-IN';
  String get currency => (settings['currency'] as String?) ?? 'INR';

  factory SchoolModel.fromJson(Map<String, dynamic> j) {
    final editors = (j['calendarEditors'] as Map<String, dynamic>?) ?? {};
    return SchoolModel(
      id: j['id'] as String? ?? '',
      name: j['name'] as String? ?? '',
      code: j['code'] as String? ?? '',
      city: j['city'] as String? ?? '',
      address: j['address'] as String? ?? '',
      phone: j['phone'] as String? ?? '',
      email: j['email'] as String? ?? '',
      principal: j['principal'] as String? ?? '',
      status: j['status'] as String? ?? 'active',
      modules: ((j['modules'] as List<dynamic>?) ?? []).map((e) => e.toString()).toList(),
      settings: (j['settings'] as Map<String, dynamic>?) ?? {},
      calendarEditors: {
        'teacher': editors['teacher'] as String?,
        'student': editors['student'] as String?,
      },
      createdAt: j['createdAt'] as String? ?? '',
      subscription: j['subscription'] as Map<String, dynamic>?,
      logo: j['logo'] as String?,
    );
  }
}

class SupportModel {
  SupportModel({required this.email, required this.phone, required this.hours, required this.helpNote});
  final String email;
  final String phone;
  final String hours;
  final String helpNote;

  factory SupportModel.fromJson(Map<String, dynamic> j) => SupportModel(
        email: j['email'] as String? ?? '',
        phone: j['phone'] as String? ?? '',
        hours: j['hours'] as String? ?? '',
        helpNote: j['helpNote'] as String? ?? '',
      );
}

class MeData {
  MeData({required this.user, required this.school, required this.support});
  final UserModel user;
  final SchoolModel? school;
  final SupportModel support;

  factory MeData.fromJson(Map<String, dynamic> j) => MeData(
        user: UserModel.fromJson(j['user'] as Map<String, dynamic>),
        school: j['school'] != null ? SchoolModel.fromJson(j['school'] as Map<String, dynamic>) : null,
        support: SupportModel.fromJson((j['support'] as Map<String, dynamic>?) ?? {}),
      );
}
