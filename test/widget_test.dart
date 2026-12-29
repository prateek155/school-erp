import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:kaksha_erp/app.dart';
import 'package:kaksha_erp/core/csv_util.dart';
import 'package:kaksha_erp/core/format.dart';
import 'package:kaksha_erp/core/portal_flavor.dart';
import 'package:kaksha_erp/data/repositories/session_controller.dart';
import 'package:kaksha_erp/data/services/api_client.dart';
import 'package:kaksha_erp/data/services/auth_service.dart';
import 'package:kaksha_erp/data/services/fcm_service.dart';
import 'package:kaksha_erp/data/services/storage_service.dart';
import 'package:kaksha_erp/ui/core/widgets.dart';

void main() {
  testWidgets('Admin & Owner start on Login; Faculty & Student portals start on complete Web+Mobile Homepages', (WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    Future<void> pumpPortal(PortalFlavor flavor) async {
      final storage = StorageService();
      final api = ApiClient(baseUrl: 'http://127.0.0.1:8787');
      final session = SessionController(
        flavor: flavor,
        api: api,
        auth: AuthService(api: api),
        fcm: FcmService(api: api, storage: storage),
        storage: storage,
      );
      await session.init();
      await tester.pumpWidget(KakshaApp(key: ValueKey('${flavor}_${tester.view.physicalSize.width}'), session: session));
      await tester.pumpAndSettle();
    }

    // Super Admin and School Admin start directly on Login
    await pumpPortal(PortalFlavor.platform);
    expect(find.text('Platform Owner Controls — Sign in'), findsOneWidget);
    expect(find.text('Forgot your password?'), findsOneWidget);

    await tester.tap(find.text('Forgot your password?'));
    await tester.pumpAndSettle();
    expect(find.text('Send reset link'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();

    await pumpPortal(PortalFlavor.admin);
    expect(find.text('School Administration — Sign in'), findsOneWidget);

    // Faculty starts on complete Faculty Homepage (desktop & mobile size)
    await pumpPortal(PortalFlavor.faculty);
    expect(find.text('FACULTY WORKSPACE · WEB & ANDROID'), findsOneWidget);
    expect(find.text('Class Attendance Queue'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await tester.tap(find.text('Faculty Sign in').first);
    await tester.pumpAndSettle();
    expect(find.text('Faculty Portal — Sign in'), findsOneWidget);
    await tester.tap(find.text('Back to Faculty Homepage'));
    await tester.pumpAndSettle();
    expect(find.text('FACULTY WORKSPACE · WEB & ANDROID'), findsOneWidget);

    // Test Mobile phone size (390x844) on Faculty & Student homepages for zero RenderFlex overflow
    tester.view.physicalSize = const Size(390, 844);
    await pumpPortal(PortalFlavor.faculty);
    expect(find.text('FACULTY WORKSPACE · WEB & ANDROID'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await pumpPortal(PortalFlavor.family);
    expect(find.text('STUDENT & PARENT APP · WEB & ANDROID'), findsOneWidget);
    expect(tester.takeException(), isNull);

    // Back to desktop size on Student & Parent Homepage + Legal pages
    tester.view.physicalSize = const Size(1280, 900);
    await pumpPortal(PortalFlavor.family);
    expect(find.text('STUDENT & PARENT APP · WEB & ANDROID'), findsOneWidget);
    expect(find.text('Privacy Policy'), findsWidgets);
    expect(find.text('Data Deletion'), findsWidgets);

    await tester.tap(find.text('Privacy Policy').first);
    await tester.pumpAndSettle();
    expect(find.text('1. Multi-School Data Isolation'), findsOneWidget);

    await tester.tap(find.text('Data Deletion'));
    await tester.pumpAndSettle();
    expect(find.text('Account & Data Deletion'), findsOneWidget);

    await tester.tap(find.text('Terms'));
    await tester.pumpAndSettle();
    expect(find.text('Terms & Conditions'), findsOneWidget);

    await tester.ensureVisible(find.text('Go to Sign in'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Go to Sign in'));
    await tester.pumpAndSettle();
    expect(find.text('Student & Parent Portal — Sign in'), findsOneWidget);
  });

  testWidgets('CompactSelect truncates long labels cleanly without RenderFlex overflow', (WidgetTester tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Padding(
            padding: const EdgeInsets.all(16),
            child: CompactSelect(
              width: 160,
              value: 'long',
              labelText: 'School filter',
              items: const [
                DropdownMenuItem(value: 'long', child: Text('All Staff (Admins, Faculty & Long School Names)')),
                DropdownMenuItem(value: 'other', child: Text('Another Very Long Workspace Name (XYZ)')),
              ],
              onChanged: (_) {},
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets('showFormDialog select handles blank Unassigned option without duplicate DropdownButton assertion', (WidgetTester tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: FilledButton(
              onPressed: () {
                showFormDialog(
                  context,
                  title: 'Add class',
                  initial: const {'grade': 'Grade 6', 'classTeacherId': ''},
                  fields: const [
                    FormFieldSpec(name: 'grade', label: 'Class / Grade', requiredField: true),
                    FormFieldSpec(
                      name: 'classTeacherId',
                      label: 'Class teacher',
                      type: FieldType.select,
                      options: [
                        FieldOption(value: '', label: 'Unassigned'),
                        FieldOption(value: 't1', label: 'Teacher One'),
                      ],
                    ),
                  ],
                  onSubmit: (_) async {},
                );
              },
              child: const Text('Open Add class'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open Add class'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('Unassigned'), findsOneWidget);
  });

  testWidgets('KakshaApp renders non-blocking boot splash immediately before session restore finishes and formats UTC timestamps in local time', (WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    final storage = StorageService();
    final api = ApiClient(baseUrl: 'http://127.0.0.1:8787');
    final session = SessionController(
      flavor: PortalFlavor.admin,
      api: api,
      auth: AuthService(api: api),
      fcm: FcmService(api: api, storage: storage),
      storage: storage,
    );

    await tester.pumpWidget(KakshaApp(session: session));
    await tester.pump();
    expect(find.text('Connecting to your workspace…'), findsOneWidget);

    await session.init();
    await tester.pumpAndSettle();
    expect(find.text('School Administration — Sign in'), findsOneWidget);
    expect(tester.takeException(), isNull);

    final utcFormatted = Formatting.fmtDateTime('2026-12-21T13:23:00.000Z');
    expect(utcFormatted, isNot('—'));
    expect(utcFormatted, contains('2026'));
  });

  test('CsvUtil prevents CSV formula injection while keeping regular values readable', () {
    final csv = CsvUtil.toCsv([
      {'Name': '=CMD("calc")', 'Phone': '+91 9876543210', 'Note': 'Safe value'},
    ]);
    expect(csv, contains("'=CMD"));
    expect(csv, contains("'+91 9876543210"));
    expect(csv, contains('Safe value'));
  });

  testWidgets('showFormDialog validates FieldType.phone and custom cross-field validators cleanly', (WidgetTester tester) async {
    var submitted = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: FilledButton(
              onPressed: () {
                showFormDialog(
                  context,
                  title: 'Test form',
                  initial: const {'phone': '', 'start': '2026-05-10', 'end': '2026-05-01'},
                  fields: [
                    const FormFieldSpec(name: 'phone', label: 'Phone', type: FieldType.phone, requiredField: true),
                    const FormFieldSpec(name: 'start', label: 'Start date', type: FieldType.date, requiredField: true),
                    FormFieldSpec(
                      name: 'end',
                      label: 'End date',
                      type: FieldType.date,
                      requiredField: true,
                      validator: (v, all) {
                        if ((v ?? '').toString().compareTo((all['start'] ?? '').toString()) < 0) {
                          return 'End date cannot be before start date.';
                        }
                        return null;
                      },
                    ),
                  ],
                  onSubmit: (_) async => submitted = true,
                );
              },
              child: const Text('Open Form'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open Form'));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField).first, 'abc');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();

    expect(find.text('Enter a valid phone number (7 to 15 digits).'), findsOneWidget);
    expect(find.text('End date cannot be before start date.'), findsOneWidget);
    expect(submitted, isFalse);
  });

  testWidgets('AsyncPanel renders shimmer skeleton during initial load on both desktop and mobile', (WidgetTester tester) async {
    for (final size in [const Size(1280, 900), const Size(390, 844)]) {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(16),
              child: AsyncPanel<Map<String, dynamic>>(
                loading: true,
                error: null,
                data: null,
                onRetry: () {},
                skeleton: const DashboardSkeleton(),
                builder: (_) => const Text('Loaded'),
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.byType(DashboardSkeleton), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(tester.takeException(), isNull);
    }

    // Default skeleton when no custom skeleton is supplied.
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: AsyncPanel<List<String>>(
              loading: true,
              error: null,
              data: null,
              onRetry: () {},
              builder: (_) => const Text('Rows'),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.byType(PageContentSkeleton), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('PortalFlavor maps URL slugs, routes, and icon assets cleanly for all four portals', (WidgetTester tester) async {
    expect(PortalFlavor.fromString('super-admin'), PortalFlavor.platform);
    expect(PortalFlavor.fromString('school-admin'), PortalFlavor.admin);
    expect(PortalFlavor.fromString('faculty'), PortalFlavor.faculty);
    expect(PortalFlavor.fromString('student'), PortalFlavor.family);

    expect(PortalFlavor.platform.urlSlug, 'super-admin');
    expect(PortalFlavor.admin.urlSlug, 'school-admin');
    expect(PortalFlavor.faculty.urlSlug, 'faculty');
    expect(PortalFlavor.family.urlSlug, 'student');

    expect(PortalFlavor.platform.homeRoute, '/super-admin');
    expect(PortalFlavor.admin.homeRoute, '/school-admin');
    expect(PortalFlavor.faculty.homeRoute, '/faculty');
    expect(PortalFlavor.family.homeRoute, '/student');

    expect(SessionController.homeRouteForRole('platform'), '/super-admin');
    expect(SessionController.homeRouteForRole('admin'), '/school-admin');
    expect(SessionController.homeRouteForRole('teacher'), '/faculty');
    expect(SessionController.homeRouteForRole('student'), '/student');

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Row(
            children: [
              PortalAppIcon(flavor: PortalFlavor.platform),
              PortalAppIcon(flavor: PortalFlavor.admin),
              PortalAppIcon(flavor: PortalFlavor.faculty),
              PortalAppIcon(flavor: PortalFlavor.family),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(PortalAppIcon), findsNWidgets(4));
    expect(tester.takeException(), isNull);
  });
}
