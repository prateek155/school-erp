import 'dart:async' show unawaited;
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:go_router/go_router.dart';

import 'core/config.dart';
import 'core/portal_flavor.dart';
import 'core/theme.dart';
import 'core/toast.dart';
import 'data/repositories/session_controller.dart';
import 'data/services/api_client.dart';
import 'data/services/auth_service.dart';
import 'data/services/fcm_service.dart';
import 'data/services/storage_service.dart';
import 'ui/admin/admin_academics.dart';
import 'ui/admin/admin_dashboard.dart';
import 'ui/admin/admin_office.dart';
import 'ui/admin/admin_people.dart';
import 'ui/admin/admin_settings.dart';
import 'ui/admin/admin_staff_attendance.dart';
import 'ui/auth/kiosk_screen.dart';
import 'ui/auth/login_screen.dart';
import 'ui/core/app_shell.dart';
import 'ui/core/widgets.dart';
import 'ui/faculty/faculty_calendar.dart';
import 'ui/faculty/faculty_my_attendance.dart';
import 'ui/faculty/faculty_screens.dart';
import 'ui/family/family_screens.dart';
import 'ui/platform/platform_controls.dart';
import 'ui/platform/platform_screens.dart';
import 'ui/public/public_pages.dart';
import 'ui/shared/shared_features.dart';

Future<void> bootKakshaApp({PortalFlavor? forcedFlavor}) async {
  WidgetsFlutterBinding.ensureInitialized();
  if (kIsWeb) {
    SemanticsBinding.instance.ensureSemantics();
  }

  final opts = AppConfig.firebaseOptions;
  if (opts != null && Firebase.apps.isEmpty) {
    try {
      await Firebase.initializeApp(options: opts).timeout(const Duration(seconds: 6));
      if (!kIsWeb) {
        FirebaseMessaging.onBackgroundMessage(kakshaFcmBackgroundHandler);
      }
    } catch (_) {
      // Fall back gracefully if native Firebase initialization throws or times out
    }
  } else if (!kIsWeb && Firebase.apps.isEmpty && AppConfig.hasFirebaseConfig) {
    try {
      await Firebase.initializeApp().timeout(const Duration(seconds: 6));
      FirebaseMessaging.onBackgroundMessage(kakshaFcmBackgroundHandler);
    } catch (_) {}
  }

  final flavor = forcedFlavor ?? PortalFlavor.detect(AppConfig.portalFlavorArg);
  final storage = StorageService();
  final api = ApiClient();
  // Wake the API immediately in parallel while storage/Firebase restore initializes.
  unawaited(api.warmUp());
  final auth = AuthService(api: api);
  final fcm = FcmService(api: api, storage: storage);
  final session = SessionController(
    flavor: flavor,
    api: api,
    auth: auth,
    fcm: fcm,
    storage: storage,
  );
  // Start session restore concurrently so Flutter renders immediately instead of blocking on a white screen.
  unawaited(session.init());

  runApp(KakshaApp(session: session));
}

class KakshaApp extends StatefulWidget {
  const KakshaApp({super.key, required this.session});
  final SessionController session;

  @override
  State<KakshaApp> createState() => _KakshaAppState();
}

class _KakshaAppState extends State<KakshaApp> {
  late final GoRouter _router = _buildRouter(widget.session);

  @override
  void dispose() {
    _router.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.session,
      builder: (context, _) => MaterialApp.router(
        title: '${AppConfig.productName} · ${widget.session.flavor.shortLabel}',
        debugShowCheckedModeBanner: false,
        theme: buildKakshaTheme(),
        routerConfig: _router,
        builder: (context, child) => ToastOverlay(
          child: !widget.session.ready
              ? _BootRestoreSplash(flavor: widget.session.flavor)
              : (child ?? const SizedBox.shrink()),
        ),
      ),
    );
  }
}

GoRouter _buildRouter(SessionController session) {
  Widget portalShell(String portal, GoRouterState state, Widget child) {
    final uid = session.me?.user.id ?? 'anon';
    return AppShell(
      key: ValueKey('shell:$portal:$uid'),
      session: session,
      portal: portal,
      currentPath: state.matchedLocation,
      child: child,
    );
  }

  Widget adminPage(GoRouterState s, Widget child, {String? module}) {
    final inner = module == null ? child : ModuleGate(session: session, module: module, child: child);
    return portalShell('admin', s, inner);
  }

  Widget teacherPage(GoRouterState s, Widget child, {String? module}) {
    final inner = module == null ? child : ModuleGate(session: session, module: module, child: child);
    return portalShell('teacher', s, inner);
  }

  Widget familyPage(GoRouterState s, Widget Function(FamilyChildState cs) body, {String? module}) {
    final uid = session.me?.user.id ?? 'anon';
    return FamilyShell(
      key: ValueKey('family:$uid'),
      session: session,
      currentPath: s.matchedLocation,
      builder: (context, cs) {
        final content = body(cs);
        return module == null ? content : ModuleGate(session: session, module: module, child: content);
      },
    );
  }

  return GoRouter(
    initialLocation: (session.flavor == PortalFlavor.family || session.flavor == PortalFlavor.faculty) ? '/' : '/login',
    refreshListenable: session,
    redirect: (context, state) {
      if (!session.ready) return null;
      final loc = state.matchedLocation;

      if (!session.isSignedIn) {
        final hasPublicHome = session.flavor == PortalFlavor.family || session.flavor == PortalFlavor.faculty;
        if (loc == '/' && !hasPublicHome) return '/login';
        if (loc == '/' ||
            loc == '/login' ||
            loc == '/kiosk' ||
            loc == '/privacy-policy' ||
            loc == '/terms' ||
            loc == '/data-deletion') {
          return null;
        }
        return hasPublicHome ? '/' : '/login';
      }

      final role = session.me!.user.role;
      final home = SessionController.homeRouteForRole(role);

      if (loc == '/' || loc == '/login') return home;
      if (loc == '/kiosk' || loc == '/privacy-policy' || loc == '/terms' || loc == '/data-deletion') return null;

      // Support legacy portal route prefixes via automatic redirect to the new URL names.
      String? legacyTarget;
      if (loc == '/platform' || loc.startsWith('/platform/')) {
        legacyTarget = '/super-admin${loc.substring('/platform'.length)}';
      } else if (loc == '/admin' || loc.startsWith('/admin/')) {
        legacyTarget = '/school-admin${loc.substring('/admin'.length)}';
      } else if (loc == '/teacher' || loc.startsWith('/teacher/')) {
        legacyTarget = '/faculty${loc.substring('/teacher'.length)}';
      } else if (loc == '/family' || loc.startsWith('/family/')) {
        legacyTarget = '/student${loc.substring('/family'.length)}';
      }
      if (legacyTarget != null) {
        final q = state.uri.query;
        return q.isEmpty ? legacyTarget : '$legacyTarget?$q';
      }

      if (loc.startsWith('/super-admin') && role != 'platform') return home;
      if (loc.startsWith('/school-admin') && role != 'admin') return home;
      if (loc.startsWith('/faculty') && role != 'teacher') return home;
      if (loc.startsWith('/student') && role != 'student' && role != 'parent') return home;

      return null;
    },
    routes: [
      GoRoute(
        path: '/',
        builder: (context, state) => session.flavor == PortalFlavor.faculty
            ? FacultyHomeScreen(session: session)
            : FamilyHomeScreen(session: session),
      ),
      GoRoute(path: '/login', builder: (context, state) => LoginScreen(session: session)),
      GoRoute(path: '/privacy-policy', builder: (context, state) => LegalPageScreen(session: session, kind: 'privacy')),
      GoRoute(path: '/terms', builder: (context, state) => LegalPageScreen(session: session, kind: 'terms')),
      GoRoute(path: '/data-deletion', builder: (context, state) => LegalPageScreen(session: session, kind: 'deletion')),
      GoRoute(
        path: '/kiosk',
        builder: (context, state) => KioskScreen(session: session, keyParam: state.uri.queryParameters['key']),
      ),

      // ── Platform / Super Admin ──
      GoRoute(path: '/super-admin', builder: (c, s) => portalShell('platform', s, PlatformDashboardScreen(session: session))),
      GoRoute(path: '/super-admin/schools', builder: (c, s) => portalShell('platform', s, PlatformSchoolsScreen(session: session))),
      GoRoute(
        path: '/super-admin/schools/:id',
        builder: (c, s) => portalShell('platform', s, PlatformSchoolDetailScreen(session: session, schoolId: s.pathParameters['id']!)),
      ),
      GoRoute(path: '/super-admin/users', builder: (c, s) => portalShell('platform', s, PlatformUsersScreen(session: session))),
      GoRoute(path: '/super-admin/modules', builder: (c, s) => portalShell('platform', s, PlatformModulesScreen(session: session))),
      GoRoute(path: '/super-admin/billing', builder: (c, s) => portalShell('platform', s, PlatformBillingScreen(session: session))),
      GoRoute(path: '/super-admin/support', builder: (c, s) => portalShell('platform', s, PlatformSupportScreen(session: session))),
      GoRoute(path: '/super-admin/audit', builder: (c, s) => portalShell('platform', s, PlatformAuditScreen(session: session))),

      // ── School Admin ──
      GoRoute(path: '/school-admin', builder: (c, s) => adminPage(s, AdminDashboardScreen(session: session))),
      GoRoute(path: '/school-admin/students', builder: (c, s) => adminPage(s, AdminStudentsScreen(session: session))),
      GoRoute(
        path: '/school-admin/students/:id',
        builder: (c, s) => adminPage(s, AdminStudentDetailScreen(session: session, studentId: s.pathParameters['id']!)),
      ),
      GoRoute(path: '/school-admin/guardians', builder: (c, s) => adminPage(s, AdminGuardiansScreen(session: session))),
      GoRoute(path: '/school-admin/teachers', builder: (c, s) => adminPage(s, AdminTeachersScreen(session: session))),
      GoRoute(path: '/school-admin/staff-attendance', builder: (c, s) => adminPage(s, AdminStaffAttendanceScreen(session: session), module: 'attendance')),
      GoRoute(path: '/school-admin/admissions', builder: (c, s) => adminPage(s, AdminAdmissionsScreen(session: session))),
      GoRoute(path: '/school-admin/classes', builder: (c, s) => adminPage(s, AdminClassesScreen(session: session))),
      GoRoute(path: '/school-admin/attendance', builder: (c, s) => adminPage(s, AdminAttendanceScreen(session: session), module: 'attendance')),
      GoRoute(path: '/school-admin/timetable', builder: (c, s) => adminPage(s, AdminTimetableScreen(session: session), module: 'timetable')),
      GoRoute(path: '/school-admin/exams', builder: (c, s) => adminPage(s, AdminExamsScreen(session: session), module: 'exams')),
      GoRoute(
        path: '/school-admin/exams/:id',
        builder: (c, s) => adminPage(s, AdminExamDetailScreen(session: session, examId: s.pathParameters['id']!), module: 'exams'),
      ),
      GoRoute(
        path: '/school-admin/exams/:id/class/:classId/subject/:subjectId',
        builder: (c, s) => adminPage(
          s,
          MarksSheetScreen(
            session: session,
            examId: s.pathParameters['id']!,
            classId: s.pathParameters['classId']!,
            subjectId: s.pathParameters['subjectId']!,
            basePath: '/school-admin/exams',
          ),
          module: 'exams',
        ),
      ),
      GoRoute(
        path: '/school-admin/exams/:id/results/:classId',
        builder: (c, s) => adminPage(
          s,
          ClassResultsScreen(
            session: session,
            examId: s.pathParameters['id']!,
            classId: s.pathParameters['classId']!,
            basePath: '/school-admin/exams',
          ),
          module: 'exams',
        ),
      ),
      GoRoute(path: '/school-admin/homework', builder: (c, s) => adminPage(s, AdminHomeworkScreen(session: session), module: 'homework')),
      GoRoute(path: '/school-admin/fees', builder: (c, s) => adminPage(s, AdminFeesScreen(session: session), module: 'fees')),
      GoRoute(path: '/school-admin/notices', builder: (c, s) => adminPage(s, AdminNoticesScreen(session: session), module: 'communication')),
      GoRoute(path: '/school-admin/requests', builder: (c, s) => adminPage(s, AdminRequestsScreen(session: session), module: 'communication')),
      GoRoute(path: '/school-admin/reports', builder: (c, s) => adminPage(s, AdminReportsScreen(session: session))),
      GoRoute(path: '/school-admin/accounts', builder: (c, s) => adminPage(s, AdminAccountsScreen(session: session))),
      GoRoute(path: '/school-admin/calendar', builder: (c, s) => adminPage(s, AdminCalendarsScreen(session: session))),
      GoRoute(path: '/school-admin/settings', builder: (c, s) => adminPage(s, AdminSettingsScreen(session: session))),
      GoRoute(path: '/school-admin/plan', builder: (c, s) => adminPage(s, AdminPlanScreen(session: session))),
      GoRoute(path: '/school-admin/audit', builder: (c, s) => adminPage(s, AdminAuditScreen(session: session))),

      // ── Faculty / Teacher ──
      GoRoute(path: '/faculty', builder: (c, s) => teacherPage(s, FacultyTodayScreen(session: session))),
      GoRoute(path: '/faculty/my-attendance', builder: (c, s) => teacherPage(s, FacultyMyAttendanceScreen(session: session), module: 'attendance')),
      GoRoute(path: '/faculty/classes', builder: (c, s) => teacherPage(s, FacultyClassesScreen(session: session))),
      GoRoute(
        path: '/faculty/classes/:id',
        builder: (c, s) => teacherPage(s, FacultyClassDetailScreen(session: session, classId: s.pathParameters['id']!)),
      ),
      GoRoute(path: '/faculty/calendar', builder: (c, s) => teacherPage(s, FacultyCalendarScreen(session: session))),
      GoRoute(
        path: '/faculty/attendance',
        builder: (c, s) => teacherPage(
          s,
          FacultyAttendanceScreen(
            session: session,
            initialClassId: s.uri.queryParameters['classId'],
          ),
          module: 'attendance',
        ),
      ),
      GoRoute(path: '/faculty/marks', builder: (c, s) => teacherPage(s, FacultyMarksScreen(session: session), module: 'exams')),
      GoRoute(
        path: '/faculty/marks/:id',
        builder: (c, s) => teacherPage(
          s,
          ExamDetailScreen(session: session, examId: s.pathParameters['id']!, basePath: '/faculty/marks', backLabel: 'Exams'),
          module: 'exams',
        ),
      ),
      GoRoute(
        path: '/faculty/marks/:id/class/:classId/subject/:subjectId',
        builder: (c, s) => teacherPage(
          s,
          MarksSheetScreen(
            session: session,
            examId: s.pathParameters['id']!,
            classId: s.pathParameters['classId']!,
            subjectId: s.pathParameters['subjectId']!,
            basePath: '/faculty/marks',
          ),
          module: 'exams',
        ),
      ),
      GoRoute(
        path: '/faculty/marks/:id/results/:classId',
        builder: (c, s) => teacherPage(
          s,
          ClassResultsScreen(
            session: session,
            examId: s.pathParameters['id']!,
            classId: s.pathParameters['classId']!,
            basePath: '/faculty/marks',
          ),
          module: 'exams',
        ),
      ),
      GoRoute(path: '/faculty/homework', builder: (c, s) => teacherPage(s, FacultyHomeworkScreen(session: session), module: 'homework')),
      GoRoute(path: '/faculty/timetable', builder: (c, s) => teacherPage(s, FacultyTimetableScreen(session: session), module: 'timetable')),
      GoRoute(path: '/faculty/notices', builder: (c, s) => teacherPage(s, FacultyNoticesScreen(session: session), module: 'communication')),
      GoRoute(path: '/faculty/messages', builder: (c, s) => teacherPage(s, FacultyMessagesScreen(session: session), module: 'communication')),

      // ── Student & Parent (shared Student portal) ──
      GoRoute(path: '/student', builder: (c, s) => familyPage(s, (cs) => FamilyOverviewScreen(session: session, child: cs.selectedChild!))),
      GoRoute(path: '/student/calendar', builder: (c, s) => familyPage(s, (_) => FamilyCalendarScreen(session: session))),
      GoRoute(path: '/student/timetable', builder: (c, s) => familyPage(s, (cs) => FamilyTimetableScreen(session: session, child: cs.selectedChild!), module: 'timetable')),
      GoRoute(path: '/student/attendance', builder: (c, s) => familyPage(s, (cs) => FamilyAttendanceScreen(session: session, studentId: cs.selectedChild!['id'] as String), module: 'attendance')),
      GoRoute(path: '/student/homework', builder: (c, s) => familyPage(s, (cs) => FamilyHomeworkScreen(session: session, child: cs.selectedChild!), module: 'homework')),
      GoRoute(path: '/student/results', builder: (c, s) => familyPage(s, (cs) => FamilyResultsScreen(session: session, studentId: cs.selectedChild!['id'] as String), module: 'exams')),
      GoRoute(path: '/student/fees', builder: (c, s) => familyPage(s, (cs) => FamilyFeesScreen(session: session, child: cs.selectedChild!), module: 'fees')),
      GoRoute(path: '/student/notices', builder: (c, s) => familyPage(s, (cs) => FamilyNoticesScreen(session: session, child: cs.selectedChild!), module: 'communication')),
      GoRoute(path: '/student/requests', builder: (c, s) => familyPage(s, (cs) => FamilyRequestsScreen(session: session, children: cs.children), module: 'communication')),
    ],
    errorBuilder: (context, state) => session.isSignedIn
        ? portalShell(SessionController.portalOfRole(session.me!.user.role), state, NotFoundView(session: session))
        : LoginScreen(session: session),
  );
}

class _BootRestoreSplash extends StatelessWidget {
  const _BootRestoreSplash({required this.flavor});
  final PortalFlavor flavor;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(gradient: KakshaColors.heroGradient),
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              PortalAppIcon(
                flavor: flavor,
                size: 56,
                radius: 14,
              ),
              const SizedBox(height: 16),
              Text(
                flavor.title,
                style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 6),
              const Text(
                'Connecting to your workspace…',
                style: TextStyle(color: Color(0xFF94A3B8), fontSize: 13),
              ),
              const SizedBox(height: 18),
              const SizedBox(
                width: 140,
                child: LinearProgressIndicator(
                  minHeight: 3,
                  backgroundColor: Color(0x26FFFFFF),
                  color: Color(0xFF38BDF8),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
