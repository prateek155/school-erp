import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kaksha_erp/domain/models.dart';
import 'package:kaksha_erp/ui/core/widgets.dart';
import 'package:kaksha_erp/ui/shared/shared_features.dart';

// Valid 1x1 transparent PNG used by the widget and encoding tests.
const _pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
final Uint8List _pngBytes = base64Decode(_pngBase64);
final String _pngDataUrl = 'data:image/png;base64,$_pngBase64';

void main() {
  group('school logo encoding', () {
    test('accepts PNG bytes and rejects invalid, empty or oversized files', () {
      expect(encodeSchoolLogo(_pngBytes), _pngDataUrl);
      expect(decodeSchoolLogo(_pngDataUrl), _pngBytes);
      expect(decodeSchoolLogo('  $_pngDataUrl  '), _pngBytes);
      expect(decodeSchoolLogo(''), isNull);
      expect(decodeSchoolLogo('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), isNull);
      expect(decodeSchoolLogo('data:image/png;base64,@@@'), isNull);
      expect(() => encodeSchoolLogo(Uint8List(0)), throwsFormatException);
      expect(() => encodeSchoolLogo(Uint8List.fromList([1, 2, 3])), throwsFormatException);
      expect(() => encodeSchoolLogo(Uint8List(kSchoolLogoMaxBytes + 1)), throwsFormatException);
    });

    test('accepts JPEG and WebP magic bytes as well', () {
      final jpeg = Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
      final webp = Uint8List.fromList([...utf8.encode('RIFF'), 0, 0, 0, 0, ...utf8.encode('WEBPVP8 ')]);
      expect(encodeSchoolLogo(jpeg), startsWith('data:image/jpeg;base64,'));
      expect(encodeSchoolLogo(webp), startsWith('data:image/webp;base64,'));
      expect(decodeSchoolLogo(encodeSchoolLogo(jpeg)), jpeg);
      expect(decodeSchoolLogo(encodeSchoolLogo(webp)), webp);
    });

    test('SchoolModel parses an optional logo and stays compatible without one', () {
      final withLogo = SchoolModel.fromJson({'name': 'Greenfield', 'logo': _pngDataUrl});
      expect(withLogo.logo, _pngDataUrl);
      final withoutLogo = SchoolModel.fromJson({'name': 'Greenfield'});
      expect(withoutLogo.logo, isNull);
    });
  });

  testWidgets('SchoolLogo renders a valid image and falls back to an icon when empty', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Row(
            children: [
              SchoolLogo(logo: _pngDataUrl, size: 64),
              const SchoolLogo(logo: null, size: 64),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(Image), findsOneWidget);
    expect(find.byIcon(Icons.school_outlined), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('report card header renders the school name with its logo', (tester) async {
    tester.view.physicalSize = const Size(1280, 1000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: FilledButton(
              onPressed: () => showReportCardDialog(context, {
                'school': {
                  'name': 'Greenfield Public School',
                  'logo': _pngDataUrl,
                  'address': '12 Station Road, Jaipur',
                },
                'exam': {'name': 'Mid Term'},
                'student': {
                  'name': 'Meera Khan',
                  'classLabel': 'Grade 6-A',
                  'rollNo': 1,
                  'admissionNo': 'GPS/2026/001',
                },
                'rows': [
                  {'subject': 'English', 'score': 82, 'grade': 'A'},
                ],
                'total': 82,
                'max': 100,
                'percent': 82.0,
                'grade': 'A',
                'passed': true,
              }),
              child: const Text('Open report card'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open report card'));
    await tester.pumpAndSettle();

    expect(find.text('Greenfield Public School'), findsOneWidget);
    expect(find.text('12 Station Road, Jaipur'), findsOneWidget);
    final logo = tester.widget<SchoolLogo>(find.byType(SchoolLogo));
    expect(logo.logo, _pngDataUrl);
    expect(find.byType(Image), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('image form field is optional and supports removing an existing logo', (tester) async {
    Map<String, dynamic>? submitted;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: FilledButton(
              onPressed: () => showFormDialog(
                context,
                title: 'Edit school details',
                initial: {'name': 'Greenfield', 'logo': _pngDataUrl},
                fields: const [
                  FormFieldSpec(name: 'name', label: 'School name', requiredField: true),
                  FormFieldSpec(name: 'logo', label: 'School logo', type: FieldType.image),
                ],
                onSubmit: (v) async {
                  submitted = Map<String, dynamic>.from(v);
                },
              ),
              child: const Text('Open edit'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open edit'));
    await tester.pumpAndSettle();
    expect(find.text('School logo (optional)'), findsOneWidget);
    expect(find.text('Change logo'), findsOneWidget);
    expect(find.text('Remove logo'), findsOneWidget);

    await tester.tap(find.text('Remove logo'));
    await tester.pump();
    expect(find.text('Choose logo'), findsOneWidget);

    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(submitted, isNotNull);
    expect(submitted!['logo'], '');
  });

  testWidgets('image form field can be skipped when creating a school', (tester) async {
    Map<String, dynamic>? submitted;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: FilledButton(
              onPressed: () => showFormDialog(
                context,
                title: 'Add school',
                initial: {'name': 'Greenfield', 'logo': ''},
                fields: const [
                  FormFieldSpec(name: 'name', label: 'School name', requiredField: true),
                  FormFieldSpec(name: 'logo', label: 'School logo', type: FieldType.image),
                ],
                onSubmit: (v) async {
                  submitted = Map<String, dynamic>.from(v);
                },
              ),
              child: const Text('Open add'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open add'));
    await tester.pumpAndSettle();
    expect(find.text('School logo (optional)'), findsOneWidget);
    expect(find.text('Choose logo'), findsOneWidget);

    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(submitted, isNotNull);
    expect(submitted!['logo'], '');
  });
}
