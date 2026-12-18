import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:kaksha_erp/app.dart';
import 'package:kaksha_erp/core/portal_flavor.dart';
import 'package:kaksha_erp/data/repositories/session_controller.dart';
import 'package:kaksha_erp/data/services/api_client.dart';
import 'package:kaksha_erp/data/services/auth_service.dart';
import 'package:kaksha_erp/data/services/fcm_service.dart';
import 'package:kaksha_erp/data/services/storage_service.dart';
import 'package:kaksha_erp/ui/core/widgets.dart';

void main() {
  testWidgets('Non-student portals start on Login; Student/Family app starts on Homepage with legal pages', (WidgetTester tester) async {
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
      await tester.pumpWidget(KakshaApp(key: ValueKey(flavor), session: session));
      await tester.pumpAndSettle();
    }

    // Super Admin, School Admin, and Faculty start directly on Login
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

    await pumpPortal(PortalFlavor.faculty);
    expect(find.text('Faculty Portal — Sign in'), findsOneWidget);

    // Student & Parent starts on the public Homepage with Privacy Policy, Terms & Data Deletion
    await pumpPortal(PortalFlavor.family);
    expect(find.text('ONE PORTAL FOR STUDENTS & PARENTS'), findsOneWidget);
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
}
