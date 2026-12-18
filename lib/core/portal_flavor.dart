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

  String get homeRoute => switch (this) {
        PortalFlavor.platform => '/platform',
        PortalFlavor.admin => '/admin',
        PortalFlavor.faculty => '/teacher',
        PortalFlavor.family => '/family',
        PortalFlavor.unified => '/login',
      };

  static PortalFlavor fromString(String value) {
    switch (value.trim().toLowerCase()) {
      case 'platform':
      case 'superadmin':
      case 'owner':
        return PortalFlavor.platform;
      case 'admin':
        return PortalFlavor.admin;
      case 'faculty':
      case 'teacher':
        return PortalFlavor.faculty;
      case 'family':
      case 'student':
      case 'parent':
        return PortalFlavor.family;
      default:
        return PortalFlavor.unified;
    }
  }

  /// Auto-detects flavor from `--dart-define=PORTAL_FLAVOR` or Web subdomain (`platform.*`, `admin.*`, `faculty.*`, `family.*`).
  static PortalFlavor detect(String dartDefine) {
    if (dartDefine.isNotEmpty) return fromString(dartDefine);
    if (kIsWeb) {
      final host = Uri.base.host.toLowerCase();
      if (host.startsWith('platform.') || host.contains('kaksha-platform')) return PortalFlavor.platform;
      if (host.startsWith('admin.') || host.contains('kaksha-admin')) return PortalFlavor.admin;
      if (host.startsWith('faculty.') || host.startsWith('teacher.') || host.contains('kaksha-faculty')) return PortalFlavor.faculty;
      if (host.startsWith('family.') || host.startsWith('student.') || host.contains('kaksha-family')) return PortalFlavor.family;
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
