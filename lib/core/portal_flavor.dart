import 'package:flutter/foundation.dart' show kIsWeb;

/// Each hosted web URL (and optional Android app flavor) locks to one portal:
/// - [platform]: Super Admin / Platform Owner (creates & manages schools)
/// - [admin]: School Admin
/// - [faculty]: Faculty / Teacher
/// - [family]: Student & Parent (shared URL)
/// - [unified]: Allows switching portals on login (useful in local dev / unified Android APK)
enum PortalFlavor {
  platform,
  admin,
  faculty,
  family,
  unified;

  String get backendPortalId => switch (this) {
        PortalFlavor.platform => 'platform',
        PortalFlavor.admin => 'admin',
        PortalFlavor.faculty => 'teacher',
        PortalFlavor.family => 'family',
        PortalFlavor.unified => 'admin',
      };

  String get title => switch (this) {
        PortalFlavor.platform => 'Platform Owner Controls',
        PortalFlavor.admin => 'School Administration',
        PortalFlavor.faculty => 'Faculty Portal',
        PortalFlavor.family => 'Student & Parent Portal',
        PortalFlavor.unified => 'Kaksha ERP',
      };

  String get shortLabel => switch (this) {
        PortalFlavor.platform => 'Super Admin',
        PortalFlavor.admin => 'School Admin',
        PortalFlavor.faculty => 'Faculty',
        PortalFlavor.family => 'Student / Parent',
        PortalFlavor.unified => 'All Portals',
      };

  String get subtitle => switch (this) {
        PortalFlavor.platform => 'Create schools, manage subscriptions, toggle modules and reset school administrators.',
        PortalFlavor.admin => 'Students, admissions, attendance, timetable, exams, fees, staff & notices.',
        PortalFlavor.faculty => 'Today’s schedule, registers, marks, homework, attendance & parent messages.',
        PortalFlavor.family => 'Attendance, timetable, homework, report cards, fees and school requests.',
        PortalFlavor.unified => 'One platform for many schools. Sign in to your assigned portal.',
      };

  String get urlSlug => switch (this) {
        PortalFlavor.platform => 'super-admin',
        PortalFlavor.admin => 'school-admin',
        PortalFlavor.faculty => 'faculty',
        PortalFlavor.family => 'student',
        PortalFlavor.unified => 'kaksha',
      };

  String get iconAssetPath => switch (this) {
        PortalFlavor.platform => 'assets/icons/super-admin.png',
        PortalFlavor.admin => 'assets/icons/school-admin.png',
        PortalFlavor.faculty => 'assets/icons/faculty.png',
        PortalFlavor.family => 'assets/icons/student.png',
        PortalFlavor.unified => 'assets/icons/school-admin.png',
      };

  String get homeRoute => switch (this) {
        PortalFlavor.platform => '/super-admin',
        PortalFlavor.admin => '/school-admin',
        PortalFlavor.faculty => '/faculty',
        PortalFlavor.family => '/student',
        PortalFlavor.unified => '/login',
      };

  static PortalFlavor fromString(String value) {
    switch (value.trim().toLowerCase()) {
      case 'super-admin':
      case 'super_admin':
      case 'superadmin':
      case 'platform':
      case 'owner':
        return PortalFlavor.platform;
      case 'school-admin':
      case 'school_admin':
      case 'schooladmin':
      case 'admin':
        return PortalFlavor.admin;
      case 'faculty':
      case 'teacher':
        return PortalFlavor.faculty;
      case 'student':
      case 'family':
      case 'parent':
        return PortalFlavor.family;
      default:
        return PortalFlavor.unified;
    }
  }

  /// Auto-detects flavor from `--dart-define=PORTAL_FLAVOR` or Web URL host (`super-admin`, `school-admin`, `faculty`, `student`).
  static PortalFlavor detect(String dartDefine) {
    if (dartDefine.isNotEmpty) return fromString(dartDefine);
    if (kIsWeb) {
      final host = Uri.base.host.toLowerCase();
      if (host.startsWith('super-admin.') ||
          host.contains('super-admin') ||
          host.startsWith('platform.') ||
          host.contains('kaksha-platform')) {
        return PortalFlavor.platform;
      }
      if (host.startsWith('school-admin.') ||
          host.contains('school-admin') ||
          host.startsWith('admin.') ||
          host.contains('kaksha-admin')) {
        return PortalFlavor.admin;
      }
      if (host.startsWith('faculty.') ||
          host.contains('faculty') ||
          host.startsWith('teacher.')) {
        return PortalFlavor.faculty;
      }
      if (host.startsWith('student.') ||
          host.contains('student') ||
          host.startsWith('family.') ||
          host.contains('kaksha-family')) {
        return PortalFlavor.family;
      }
    }
    return PortalFlavor.unified;
  }

  static PortalFlavor forBackendPortal(String portal) => switch (portal) {
        'platform' => PortalFlavor.platform,
        'admin' => PortalFlavor.admin,
        'teacher' => PortalFlavor.faculty,
        'family' => PortalFlavor.family,
        _ => PortalFlavor.unified,
      };
}
