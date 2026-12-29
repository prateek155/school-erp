import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';
import '../shared/shared_features.dart';

class AdminStudentsScreen extends StatefulWidget {
  const AdminStudentsScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminStudentsScreen> createState() => _AdminStudentsScreenState();
}

class _AdminStudentsScreenState extends State<AdminStudentsScreen> {
  List<Map<String, dynamic>> _students = [];
  List<Map<String, dynamic>> _classes = [];
  String _search = '';
  String _classFilter = '';
  String _statusFilter = 'enrolled';
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await Future.wait([
        widget.session.call('listStudents'),
        widget.session.call('reference'),
      ]);
      final ref = Map<String, dynamic>.from(res[1] as Map);
      if (mounted) {
        setState(() {
          _students = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
          _classes = ((ref['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  Future<void> _openAddStudent() async {
    final classOpts = [for (final c in _classes) FieldOption(value: c['id'] as String, label: c['label'] as String)];
    if (classOpts.isEmpty) {
      appToast.warning('Create a class first in Classes & Subjects before adding students.');
      return;
    }
    await showFormDialog(
      context,
      title: 'Add student',
      intro: 'Creates the student record, student sign-in account, and links or creates a guardian.',
      submitLabel: 'Create student',
      initial: {
        'classId': _classes.first['id'],
        'gender': 'F',
        'guardianRelation': 'Mother',
      },
      fields: [
        const FormFieldSpec(name: 'name', label: 'Student name', requiredField: true),
        const FormFieldSpec(name: 'admissionNo', label: 'Admission number', placeholder: 'Auto-generated if left blank', maxLength: 32),
        const FormFieldSpec(
          name: 'email',
          label: 'Student email',
          type: FieldType.email,
          maxLength: 160,
          placeholder: 'Real email, or leave blank',
          hint: 'If left blank, the email stays empty and the student signs in with their User ID and can add their email later.',
        ),
        FormFieldSpec(name: 'classId', label: 'Class', type: FieldType.select, requiredField: true, options: classOpts),
        FormFieldSpec(
          name: 'dob',
          label: 'Date of birth',
          type: FieldType.date,
          requiredField: true,
          validator: (v, _) => (v is String && v.trim().compareTo(Formatting.todayIso()) >= 0) ? 'Date of birth must be in the past.' : null,
        ),
        const FormFieldSpec(
          name: 'gender',
          label: 'Gender',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'F', label: 'Female'),
            FieldOption(value: 'M', label: 'Male'),
            FieldOption(value: 'X', label: 'Other'),
          ],
        ),
        const FormFieldSpec(name: 'guardianName', label: 'Parent / guardian name', requiredField: true),
        const FormFieldSpec(name: 'guardianRelation', label: 'Relation', requiredField: true, placeholder: 'Mother / Father / Guardian'),
        const FormFieldSpec(name: 'guardianPhone', label: 'Guardian phone', type: FieldType.phone, requiredField: true),
        const FormFieldSpec(name: 'guardianEmail', label: 'Guardian email', type: FieldType.email),
        const FormFieldSpec(name: 'address', label: 'Address', type: FieldType.textarea),
      ],
      onSubmit: (v) async {
        final created = Map<String, dynamic>.from(await widget.session.call('createStudent', [v]) as Map);
        appToast.success('Student added cleanly');
        if (mounted && (created['id'] as String?) != null) {
          await _load();
          if (mounted) context.go('/school-admin/students/${created['id']}');
        }
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final filtered = _students.where((s) {
      if (_statusFilter.isNotEmpty && s['status'] != _statusFilter) return false;
      if (_classFilter.isNotEmpty && s['classId'] != _classFilter) return false;
      if (_search.isNotEmpty) {
        final q = _search.toLowerCase();
        final hay = '${s['name'] ?? ''} ${s['admissionNo'] ?? ''} ${s['classLabel'] ?? ''} ${s['guardians'] ?? ''}'.toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();

    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _students,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Students',
            subtitle: '${_students.length} student records in school',
            actions: [
              OutlinedButton.icon(
                onPressed: () => showBulkImportDialog(
                  context,
                  session: widget.session,
                  kind: 'students',
                  classLabels: [for (final c in _classes) c['label'] as String],
                  onImported: _load,
                ),
                icon: const Icon(Icons.upload_file_outlined, size: 16),
                label: const Text('Bulk import CSV'),
              ),
              FilledButton.icon(
                onPressed: _openAddStudent,
                icon: const Icon(Icons.add, size: 16),
                label: const Text('Add student'),
              ),
            ],
          ),
          PanelCard(
            child: Wrap(
              spacing: 12,
              runSpacing: 12,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                SizedBox(
                  width: 240,
                  child: TextField(
                    decoration: const InputDecoration(hintText: 'Search name, admission no…', prefixIcon: Icon(Icons.search, size: 18)),
                    onChanged: (v) => setState(() => _search = v),
                  ),
                ),
                CompactSelect(
                  width: 190,
                  value: _classFilter,
                  labelText: 'Class',
                  items: [
                    const DropdownMenuItem(value: '', child: Text('All classes')),
                    for (final c in _classes) DropdownMenuItem(value: c['id'] as String, child: Text(c['label'] as String)),
                  ],
                  onChanged: (v) => setState(() => _classFilter = v ?? ''),
                ),
                CompactSelect(
                  width: 170,
                  value: _statusFilter,
                  labelText: 'Status',
                  items: const [
                    DropdownMenuItem(value: 'enrolled', child: Text('Enrolled')),
                    DropdownMenuItem(value: 'withdrawn', child: Text('Withdrawn')),
                    DropdownMenuItem(value: '', child: Text('All statuses')),
                  ],
                  onChanged: (v) => setState(() => _statusFilter = v ?? ''),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          PanelCard(
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: filtered,
              empty: const EmptyState(title: 'No matching students', subtitle: 'Adjust your filters or add a new student.'),
              cols: [
                TableCol(
                  head: 'Student',
                  lead: true,
                  cell: (r) => InkWell(
                    onTap: () => context.go('/school-admin/students/${r['id']}'),
                    child: Text(
                      r['name'] as String? ?? '',
                      style: const TextStyle(color: KakshaColors.blue, fontWeight: FontWeight.w600),
                    ),
                  ),
                ),
                TableCol(head: 'Admission No', cell: (r) => Text(r['admissionNo'] as String? ?? '')),
                TableCol(head: 'Class', cell: (r) => Text(r['classLabel'] as String? ?? '—')),
                TableCol(head: 'Roll', numeric: true, cell: (r) => Text('${r['rollNo'] ?? ''}')),
                TableCol(head: 'Guardians', cell: (r) => Text((r['guardians'] as String?)?.isNotEmpty == true ? r['guardians'] as String : '—')),
                TableCol(head: 'Status', cell: (r) => StatusBadge(value: r['status'] as String? ?? 'enrolled')),
                TableCol(
                  head: '',
                  cell: (r) => TextButton(
                    onPressed: () => context.go('/school-admin/students/${r['id']}'),
                    child: const Text('Open'),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class AdminStudentDetailScreen extends StatefulWidget {
  const AdminStudentDetailScreen({super.key, required this.session, required this.studentId});
  final SessionController session;
  final String studentId;

  @override
  State<AdminStudentDetailScreen> createState() => _AdminStudentDetailScreenState();
}

class _AdminStudentDetailScreenState extends State<AdminStudentDetailScreen> {
  Map<String, dynamic>? _bundle;
  List<Map<String, dynamic>> _classes = [];
  List<Map<String, dynamic>> _allGuardians = [];
  Map<String, dynamic>? _att;
  List<Map<String, dynamic>> _invoices = [];
  List<Map<String, dynamic>> _exams = [];
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await Future.wait([
        widget.session.call('getStudent', [widget.studentId]),
        widget.session.call('reference'),
        widget.session.call('listGuardians'),
      ]);
      final bundle = Map<String, dynamic>.from(res[0] as Map);
      final ref = Map<String, dynamic>.from(res[1] as Map);
      final gs = (res[2] as List<dynamic>).cast<Map<String, dynamic>>();

      Map<String, dynamic>? att;
      List<Map<String, dynamic>> invs = [];
      List<Map<String, dynamic>> exams = [];
      if (widget.session.hasModule('attendance')) {
        att = Map<String, dynamic>.from(await widget.session.call('studentAttendance', [widget.studentId]) as Map);
      }
      if (widget.session.hasModule('fees')) {
        final invRes = Map<String, dynamic>.from(await widget.session.call('studentInvoices', [widget.studentId]) as Map);
        invs = ((invRes['invoices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      }
      if (widget.session.hasModule('exams')) {
        exams = (await widget.session.call('listExams', [widget.studentId]) as List<dynamic>).cast<Map<String, dynamic>>();
      }

      if (mounted) {
        setState(() {
          _bundle = bundle;
          _classes = ((ref['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
          _allGuardians = gs;
          _att = att;
          _invoices = invs;
          _exams = exams;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  Future<void> _editStudent(Map<String, dynamic> st) async {
    final classOpts = [for (final c in _classes) FieldOption(value: c['id'] as String, label: c['label'] as String)];
    await showFormDialog(
      context,
      title: 'Edit student',
      initial: {
        'name': st['name'],
        'admissionNo': st['admissionNo'],
        'email': st['email'] ?? '',
        'classId': st['classId'],
        'dob': st['dob'],
        'gender': st['gender'],
        'address': st['address'],
      },
      fields: [
        const FormFieldSpec(name: 'name', label: 'Full name', requiredField: true),
        const FormFieldSpec(name: 'admissionNo', label: 'Admission no', requiredField: true),
        const FormFieldSpec(
          name: 'email',
          label: 'Student email',
          type: FieldType.email,
          maxLength: 160,
          placeholder: 'Real email, or leave blank',
        ),
        FormFieldSpec(name: 'classId', label: 'Class', type: FieldType.select, requiredField: true, options: classOpts),
        FormFieldSpec(
          name: 'dob',
          label: 'Date of birth',
          type: FieldType.date,
          requiredField: true,
          validator: (v, _) => (v is String && v.trim().compareTo(Formatting.todayIso()) >= 0) ? 'Date of birth must be in the past.' : null,
        ),
        const FormFieldSpec(
          name: 'gender',
          label: 'Gender',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'F', label: 'Female'),
            FieldOption(value: 'M', label: 'Male'),
            FieldOption(value: 'X', label: 'Other'),
          ],
        ),
        const FormFieldSpec(name: 'address', label: 'Address', type: FieldType.textarea),
      ],
      onSubmit: (v) async {
        await widget.session.call('updateStudent', [st['id'], v]);
        appToast.success('Student record updated');
        await _load();
      },
    );
  }

  Future<void> _linkExistingGuardian(Map<String, dynamic> st, List<Map<String, dynamic>> currentGuardians) async {
    if (currentGuardians.length >= 3) {
      appToast.warning('Maximum 3 parents/guardians can be paired to a student. Unpair one first.');
      return;
    }
    final linkedIds = {for (final g in currentGuardians) g['id'] as String};
    final candidates = _allGuardians.where((g) => !linkedIds.contains(g['id'])).toList();
    if (candidates.isEmpty) {
      appToast.info('Every guardian in this school is already linked, or create a new one.');
      return;
    }
    await showFormDialog(
      context,
      title: 'Pair existing parent / guardian',
      intro: 'Paired: ${currentGuardians.length}/3 parents for ${st['name']}.',
      initial: {'guardianId': candidates.first['id']},
      submitLabel: 'Pair parent',
      fields: [
        FormFieldSpec(
          name: 'guardianId',
          label: 'Guardian',
          type: FieldType.select,
          requiredField: true,
          options: [
            for (final g in candidates)
              FieldOption(value: g['id'] as String, label: '${g['name']} · ${g['relation'] ?? 'Guardian'} (${g['phone'] ?? ''})'),
          ],
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('linkGuardian', [v['guardianId'], st['id'], true]);
        appToast.success('Guardian linked');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final bundle = _bundle;
    final st = bundle == null ? null : Map<String, dynamic>.from(bundle['student'] as Map);
    final guardians = ((bundle?['guardians'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final attTotals = (_att?['totals'] as Map<String, dynamic>?) ?? {};

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: bundle,
      onRetry: _load,
      builder: (b) {
        final s = st!;
        final withdrawn = s['status'] == 'withdrawn';
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            PageHeader(
              title: s['name'] as String? ?? 'Student',
              subtitle: '${b['classLabel'] ?? ''} · Admission ${s['admissionNo'] ?? ''} · Roll ${s['rollNo'] ?? ''}',
              backLabel: 'Students',
              onBack: () => context.go('/school-admin/students'),
              actions: [
                StatusBadge(value: s['status'] as String? ?? 'enrolled'),
                OutlinedButton(onPressed: () => _editStudent(s), child: const Text('Edit')),
                OutlinedButton(
                  onPressed: () => showConfirmDialog(
                    context,
                    title: withdrawn ? 'Re-enrol student?' : 'Withdraw student?',
                    message: withdrawn
                        ? 'Re-enrol ${s['name']} and restore their enrolled student status?'
                        : 'Withdrawing ${s['name']} will mark their record withdrawn and deactivate their sign-in access.',
                    confirmLabel: withdrawn ? 'Re-enrol' : 'Withdraw',
                    danger: !withdrawn,
                    onConfirm: () async {
                      await widget.session.call('setStudentStatus', [s['id'], withdrawn ? 'enrolled' : 'withdrawn']);
                      appToast.success(withdrawn ? 'Student re-enrolled' : 'Student withdrawn');
                      await _load();
                    },
                  ),
                  child: Text(withdrawn ? 'Re-enrol' : 'Withdraw'),
                ),
              ],
            ),
            PanelCard(
              title: 'Student details',
              child: DetailList(
                items: [
                  ('Class', b['classLabel'] as String? ?? '—'),
                  ('Student email', (s['email'] as String?)?.isNotEmpty == true ? s['email'] as String : '—'),
                  ('Class teacher', (b['classTeacher'] as String?)?.isNotEmpty == true ? b['classTeacher'] as String : '—'),
                  ('Roll no', '${s['rollNo'] ?? '—'}'),
                  ('Date of birth', Formatting.fmtDate(s['dob'] as String?)),
                  (
                    'Gender',
                    switch (s['gender']) {
                      'F' => 'Female',
                      'M' => 'Male',
                      'X' => 'Other',
                      _ => (s['gender'] as String?) ?? '—',
                    }
                  ),
                  ('Address', (s['address'] as String?)?.isNotEmpty == true ? s['address'] as String : '—'),
                ],
              ),
            ),
            const SizedBox(height: 16),
            PanelCard(
              title: 'Parents & guardians (${guardians.length}/3 paired)',
              actions: [
                OutlinedButton(
                  onPressed: guardians.length >= 3
                      ? () => appToast.warning('Maximum 3 parents/guardians paired. Unpair one first.')
                      : () => _linkExistingGuardian(s, guardians),
                  child: const Text('Pair existing'),
                ),
                FilledButton(
                  onPressed: guardians.length >= 3
                      ? () => appToast.warning('Maximum 3 parents/guardians paired. Unpair one first.')
                      : () => showFormDialog(
                            context,
                            title: 'Add & pair parent / guardian',
                            intro: 'Paired: ${guardians.length}/3 parents for ${s['name']}.',
                            initial: {'relation': 'Father'},
                            fields: const [
                              FormFieldSpec(name: 'name', label: 'Name', requiredField: true),
                              FormFieldSpec(name: 'relation', label: 'Relation', requiredField: true),
                              FormFieldSpec(name: 'phone', label: 'Phone', type: FieldType.phone, requiredField: true),
                              FormFieldSpec(name: 'email', label: 'Email', type: FieldType.email),
                            ],
                            onSubmit: (v) async {
                              await widget.session.call('saveGuardian', [{...v, 'studentId': s['id']}]);
                              appToast.success('Guardian added and paired');
                              await _load();
                            },
                          ),
                  child: const Text('New parent'),
                ),
              ],
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: guardians,
                empty: const EmptyState(title: 'No parents paired yet', subtitle: 'Pair up to 3 parents or guardians with this student.'),
                cols: [
                  TableCol(head: 'Name', lead: true, cell: (g) => Text(g['name'] as String? ?? '')),
                  TableCol(head: 'Relation', cell: (g) => Text(g['relation'] as String? ?? '')),
                  TableCol(head: 'Phone', cell: (g) => Text(g['phone'] as String? ?? '')),
                  TableCol(head: 'Email', cell: (g) => Text((g['email'] as String?)?.isNotEmpty == true ? g['email'] as String : '—')),
                  TableCol(
                    head: '',
                    cell: (g) => TextButton(
                      onPressed: () => showConfirmDialog(
                        context,
                        title: 'Unpair parent / guardian?',
                        message: 'Unpair ${g['name']} from ${s['name']}?',
                        confirmLabel: 'Unpair',
                        danger: true,
                        onConfirm: () async {
                          await widget.session.call('linkGuardian', [g['id'], s['id'], false]);
                          appToast.success('Parent unpaired');
                          await _load();
                        },
                      ),
                      child: const Text('Unpair', style: TextStyle(color: KakshaColors.bad)),
                    ),
                  ),
                ],
              ),
            ),
            if (_att != null) ...[
              const SizedBox(height: 16),
              PanelCard(
                title: 'Attendance summary (${_att!['percent'] != null ? '${_att!['percent']}%' : 'No data'})',
                child: FactGrid(
                  inset: true,
                  items: [
                    FactItem(label: 'Present', value: '${attTotals['present'] ?? 0}'),
                    FactItem(label: 'Absent', value: '${attTotals['absent'] ?? 0}'),
                    FactItem(label: 'Leave', value: '${attTotals['leave'] ?? 0}'),
                    FactItem(label: 'Late', value: '${attTotals['late'] ?? 0}'),
                  ],
                ),
              ),
            ],
            if (widget.session.hasModule('exams')) ...[
              const SizedBox(height: 16),
              PanelCard(
                title: 'Published report cards',
                flush: true,
                child: ResponsiveTable<Map<String, dynamic>>(
                  rows: _exams.where((e) => e['status'] == 'published').toList(),
                  empty: const EmptyState(title: 'No published exams yet'),
                  cols: [
                    TableCol(head: 'Exam', lead: true, cell: (e) => Text(e['name'] as String? ?? '')),
                    TableCol(head: 'Dates', cell: (e) => Text('${Formatting.fmtDate(e['start'] as String?)} – ${Formatting.fmtDate(e['end'] as String?)}')),
                    TableCol(
                      head: '',
                      cell: (e) => OutlinedButton(
                        onPressed: () async {
                          try {
                            final card = Map<String, dynamic>.from(await widget.session.call('reportCard', [e['id'], s['id']]) as Map);
                            if (context.mounted) await showReportCardDialog(context, card);
                          } catch (err) {
                            appToast.error(err.toString());
                          }
                        },
                        child: const Text('Report card'),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            if (widget.session.hasModule('fees')) ...[
              const SizedBox(height: 16),
              PanelCard(
                title: 'Fee invoices',
                flush: true,
                child: ResponsiveTable<Map<String, dynamic>>(
                  rows: _invoices,
                  empty: const EmptyState(title: 'No invoices raised yet'),
                  cols: [
                    TableCol(head: 'Invoice', lead: true, cell: (inv) => Text('${inv['number']} · ${inv['title']}')),
                    TableCol(head: 'Due', cell: (inv) => Text(Formatting.fmtDate(inv['dueOn'] as String?))),
                    TableCol(head: 'Amount', numeric: true, cell: (inv) => Text(Formatting.fmtMoney((inv['amount'] as num?) ?? 0))),
                    TableCol(head: 'Status', cell: (inv) => StatusBadge(value: inv['status'] as String? ?? '')),
                    TableCol(
                      head: '',
                      cell: (inv) => OutlinedButton(
                        onPressed: () => showInvoiceDialog(
                          context,
                          inv: inv,
                          student: {'name': s['name'] ?? '', 'classLabel': b['classLabel'] ?? '', 'admissionNo': s['admissionNo'] ?? ''},
                          school: {'name': widget.session.me?.school?.name ?? '', 'address': widget.session.me?.school?.address ?? ''},
                        ),
                        child: const Text('View'),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
        );
      },
    );
  }
}

class AdminGuardiansScreen extends StatefulWidget {
  const AdminGuardiansScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminGuardiansScreen> createState() => _AdminGuardiansScreenState();
}

class _AdminGuardiansScreenState extends State<AdminGuardiansScreen> {
  List<Map<String, dynamic>> _rows = [];
  List<Map<String, dynamic>> _students = [];
  String _search = '';
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await Future.wait([
        widget.session.call('listGuardians'),
        widget.session.call('listStudents'),
      ]);
      if (mounted) {
        setState(() {
          _rows = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
          _students = (res[1] as List<dynamic>)
              .cast<Map<String, dynamic>>()
              .where((s) => s['status'] == 'enrolled')
              .toList()
            ..sort((a, b) => (a['name'] as String? ?? '').compareTo(b['name'] as String? ?? ''));
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  Map<String, int> get _pairedParentCounts {
    final counts = <String, int>{};
    for (final row in _rows) {
      for (final c in ((row['children'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>()) {
        final sid = c['id'] as String?;
        if (sid != null) counts[sid] = (counts[sid] ?? 0) + 1;
      }
    }
    return counts;
  }

  List<FieldOption> _studentOptionsFor(Set<String> alreadyPairedToThisGuardian) {
    final counts = _pairedParentCounts;
    return [
      for (final s in _students)
        () {
          final sid = s['id'] as String;
          final c = counts[sid] ?? 0;
          final atLimit = c >= 3 && !alreadyPairedToThisGuardian.contains(sid);
          return FieldOption(
            value: sid,
            label: '${s['name']} · ${s['classLabel'] ?? ''} ($c/3 parents${atLimit ? ' · Full' : ''})',
          );
        }(),
    ];
  }

  Future<void> _unpairChild(Map<String, dynamic> g, Map<String, dynamic> child) async {
    await showConfirmDialog(
      context,
      title: 'Unpair student?',
      message: 'Unpair ${child['name']} from ${g['name']}? ${g['name']} will immediately lose access to this student’s records.',
      confirmLabel: 'Unpair',
      danger: true,
      onConfirm: () async {
        await widget.session.call('linkGuardian', [g['id'], child['id'], false]);
        appToast.success('Unpaired ${child['name']} from ${g['name']}');
        await _load();
      },
    );
  }

  Future<void> _editGuardian([Map<String, dynamic>? g]) async {
    final existingIds = [
      for (final c in ((g?['children'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>())
        c['id'] as String,
    ];
    await showFormDialog(
      context,
      title: g == null ? 'Add guardian & pair children' : 'Edit guardian & paired children',
      intro: 'Pair this parent/guardian with their student(s) (max 3 parents per student) so their Family portal strictly shows only linked children.',
      initial: {
        'name': g?['name'] ?? '',
        'relation': g?['relation'] ?? 'Parent',
        'phone': g?['phone'] ?? '',
        'email': g?['email'] ?? '',
        'studentIds': existingIds,
      },
      fields: [
        const FormFieldSpec(name: 'name', label: 'Full name', requiredField: true),
        const FormFieldSpec(name: 'relation', label: 'Relation', requiredField: true),
        const FormFieldSpec(name: 'phone', label: 'Phone', type: FieldType.phone, requiredField: true),
        const FormFieldSpec(name: 'email', label: 'Email', type: FieldType.email),
        FormFieldSpec(
          name: 'studentIds',
          label: 'Paired students (max 3 parents per student)',
          type: FieldType.multiCheck,
          options: _studentOptionsFor(existingIds.toSet()),
          hint: _students.isEmpty
              ? 'Add students first to pair them with this parent.'
              : 'Select up to 3 parents per student; uncheck any student to unpair them.',
        ),
      ],
      onSubmit: (v) async {
        if (g == null) {
          final phoneDigits = (v['phone'] ?? '').toString().replaceAll(RegExp(r'\D'), '');
          final cleanEmail = (v['email'] ?? '').toString().trim().toLowerCase();
          final dup = _rows.where((row) {
            final rDigits = (row['phone'] ?? '').toString().replaceAll(RegExp(r'\D'), '');
            final rEmail = (row['email'] ?? '').toString().trim().toLowerCase();
            return (phoneDigits.isNotEmpty && rDigits == phoneDigits) || (cleanEmail.isNotEmpty && rEmail == cleanEmail);
          }).firstOrNull;
          if (dup != null && mounted) {
            final proceed = await showConfirmDialog(
              context,
              title: 'Possible duplicate guardian',
              message:
                  '${dup['name']} already uses that phone or email (${dup['phone'] ?? ''}). Use Pair existing on a student profile to link an existing parent, or click Create anyway to add a separate record.',
              confirmLabel: 'Create anyway',
              onConfirm: () async {},
            );
            if (proceed != true) return;
          }
        }
        await widget.session.call('saveGuardian', [v, if (g != null) g['id']]);
        appToast.success(g == null ? 'Guardian created and paired' : 'Guardian and pairing updated');
        await _load();
      },
    );
  }

  Future<void> _pairChildren(Map<String, dynamic> g) async {
    final existingIds = [
      for (final c in ((g['children'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>())
        c['id'] as String,
    ];
    await showFormDialog(
      context,
      title: 'Pair / unpair children · ${g['name'] ?? ''}',
      intro: 'Select students to pair or uncheck to unpair (limit: 3 parents/guardians per student).',
      submitLabel: 'Save pairing',
      initial: {'studentIds': existingIds},
      fields: [
        FormFieldSpec(
          name: 'studentIds',
          label: 'Students',
          type: FieldType.multiCheck,
          options: _studentOptionsFor(existingIds.toSet()),
          hint: _students.isEmpty ? 'No enrolled students yet.' : null,
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('saveGuardian', [
          {
            'name': g['name'] ?? '',
            'relation': g['relation'] ?? 'Parent',
            'phone': g['phone'] ?? '',
            'email': g['email'] ?? '',
            'studentIds': v['studentIds'] ?? const <String>[],
          },
          g['id'],
        ]);
        appToast.success('Parent–student pairing updated');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final filtered = _rows.where((g) {
      if (_search.isEmpty) return true;
      final q = _search.toLowerCase();
      final kids = ((g['children'] as List<dynamic>?) ?? []).map((k) => k['name'] ?? '').join(' ');
      return '${g['name'] ?? ''} ${g['phone'] ?? ''} ${g['email'] ?? ''} $kids'.toLowerCase().contains(q);
    }).toList();

    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _rows,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Guardians',
            subtitle: '${_rows.length} parent / guardian contacts',
            actions: [
              FilledButton.icon(onPressed: () => _editGuardian(), icon: const Icon(Icons.add, size: 16), label: const Text('Add guardian')),
            ],
          ),
          PanelCard(
            child: TextField(
              decoration: const InputDecoration(hintText: 'Search guardian name, phone, or email…', prefixIcon: Icon(Icons.search, size: 18)),
              onChanged: (v) => setState(() => _search = v),
            ),
          ),
          const SizedBox(height: 16),
          PanelCard(
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: filtered,
              empty: const EmptyState(title: 'No guardians found'),
              cols: [
                TableCol(head: 'Name', lead: true, cell: (g) => Text(g['name'] as String? ?? '')),
                TableCol(head: 'Relation', cell: (g) => Text(g['relation'] as String? ?? '')),
                TableCol(head: 'Phone', cell: (g) => Text(g['phone'] as String? ?? '')),
                TableCol(head: 'Email', cell: (g) => Text((g['email'] as String?)?.isNotEmpty == true ? g['email'] as String : '—')),
                TableCol(
                  head: 'Paired children',
                  cell: (g) {
                    final kids = ((g['children'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
                    if (kids.isEmpty) return const StatusBadge(value: 'unassigned', labelOverride: 'Not paired yet');
                    return Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      children: [
                        for (final k in kids)
                          InputChip(
                            label: Text('${k['name']} (${k['classLabel'] ?? ''})'),
                            onPressed: () => context.go('/school-admin/students/${k['id']}'),
                            deleteIcon: const Icon(Icons.close, size: 15),
                            deleteButtonTooltipMessage: 'Unpair from ${g['name']}',
                            onDeleted: () => _unpairChild(g, k),
                          ),
                      ],
                    );
                  },
                ),
                TableCol(
                  head: 'Actions',
                  cell: (g) => Wrap(
                    spacing: 6,
                    children: [
                      OutlinedButton.icon(
                        onPressed: () => _pairChildren(g),
                        icon: const Icon(Icons.link, size: 15),
                        label: const Text('Pair children'),
                      ),
                      TextButton(onPressed: () => _editGuardian(g), child: const Text('Edit')),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class AdminTeachersScreen extends StatefulWidget {
  const AdminTeachersScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminTeachersScreen> createState() => _AdminTeachersScreenState();
}

class _AdminTeachersScreenState extends State<AdminTeachersScreen> {
  List<Map<String, dynamic>> _rows = [];
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.session.call('listTeachers');
      if (mounted) {
        setState(() {
          _rows = (res as List<dynamic>).cast<Map<String, dynamic>>();
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  Future<void> _openEditor([Map<String, dynamic>? t]) async {
    await showFormDialog(
      context,
      title: t == null ? 'Add teacher' : 'Edit teacher',
      intro: t == null ? 'Creates both the teacher profile and a faculty sign-in account.' : null,
      initial: {
        'name': t?['name'] ?? '',
        'employeeNo': t?['employeeNo'] ?? '',
        'phone': t?['phone'] ?? '',
        'email': t?['email'] ?? '',
        'joinedOn': t?['joinedOn'] ?? Formatting.todayIso(),
        'status': t?['status'] ?? 'active',
      },
      fields: [
        const FormFieldSpec(name: 'name', label: 'Full name', requiredField: true),
        const FormFieldSpec(name: 'employeeNo', label: 'Employee number', requiredField: true, placeholder: 'e.g. T-109'),
        const FormFieldSpec(name: 'email', label: 'Email', type: FieldType.email, requiredField: true),
        const FormFieldSpec(name: 'phone', label: 'Phone', type: FieldType.phone),
        FormFieldSpec(
          name: 'joinedOn',
          label: 'Joined date',
          type: FieldType.date,
          requiredField: true,
          validator: (v, _) => (v is String && v.trim().compareTo(Formatting.addDays(Formatting.todayIso(), 90)) > 0)
              ? 'Joining date cannot be more than 90 days in the future.'
              : null,
        ),
        const FormFieldSpec(
          name: 'status',
          label: 'Status',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'active', label: 'Active'),
            FieldOption(value: 'left', label: 'Left / Inactive'),
          ],
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('saveTeacher', [v, if (t != null) t['id']]);
        appToast.success(t == null ? 'Teacher added' : 'Teacher updated');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _rows,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Teachers',
            subtitle: '${_rows.length} faculty members',
            actions: [
              OutlinedButton.icon(
                onPressed: () => showBulkImportDialog(
                  context,
                  session: widget.session,
                  kind: 'teachers',
                  onImported: _load,
                ),
                icon: const Icon(Icons.upload_file_outlined, size: 16),
                label: const Text('Bulk import CSV'),
              ),
              FilledButton.icon(
                onPressed: () => _openEditor(),
                icon: const Icon(Icons.add, size: 16),
                label: const Text('Add teacher'),
              ),
            ],
          ),
          PanelCard(
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: _rows,
              empty: const EmptyState(title: 'No teachers added yet'),
              cols: [
                TableCol(head: 'Name', lead: true, cell: (t) => Text(t['name'] as String? ?? '')),
                TableCol(head: 'Emp No', cell: (t) => Text(t['employeeNo'] as String? ?? '—')),
                TableCol(head: 'Email', cell: (t) => Text(t['email'] as String? ?? '')),
                TableCol(head: 'Class teacher', cell: (t) => Text((t['classTeacherOf'] as String?)?.isNotEmpty == true ? t['classTeacherOf'] as String : '—')),
                TableCol(head: 'Joined', cell: (t) => Text(Formatting.fmtDate(t['joinedOn'] as String?))),
                TableCol(head: 'Status', cell: (t) => StatusBadge(value: t['status'] as String? ?? 'active')),
                TableCol(head: '', cell: (t) => TextButton(onPressed: () => _openEditor(t), child: const Text('Edit'))),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class AdminAdmissionsScreen extends StatefulWidget {
  const AdminAdmissionsScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminAdmissionsScreen> createState() => _AdminAdmissionsScreenState();
}

class _AdminAdmissionsScreenState extends State<AdminAdmissionsScreen> {
  List<Map<String, dynamic>> _rows = [];
  List<Map<String, dynamic>> _classes = [];
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await Future.wait([
        widget.session.call('listAdmissions'),
        widget.session.call('reference'),
      ]);
      final ref = Map<String, dynamic>.from(res[1] as Map);
      if (mounted) {
        setState(() {
          _rows = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
          _classes = ((ref['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  Future<void> _newApplication() async {
    final classOpts = [for (final c in _classes) FieldOption(value: c['id'] as String, label: c['label'] as String)];
    if (classOpts.isEmpty) {
      appToast.warning('Create a class first before recording admission applications.');
      return;
    }
    await showFormDialog(
      context,
      title: 'New admission application',
      initial: {'classId': _classes.first['id'], 'gender': 'F', 'guardianRelation': 'Mother'},
      fields: [
        const FormFieldSpec(name: 'applicantName', label: 'Applicant name', requiredField: true, maxLength: 100),
        FormFieldSpec(
          name: 'dob',
          label: 'Date of birth',
          type: FieldType.date,
          requiredField: true,
          validator: (v, _) => (v is String && v.trim().compareTo(Formatting.todayIso()) >= 0) ? 'Date of birth must be in the past.' : null,
        ),
        const FormFieldSpec(
          name: 'gender',
          label: 'Gender',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'F', label: 'Female'),
            FieldOption(value: 'M', label: 'Male'),
            FieldOption(value: 'X', label: 'Other'),
          ],
        ),
        FormFieldSpec(name: 'classId', label: 'Applying for class', type: FieldType.select, requiredField: true, options: classOpts),
        const FormFieldSpec(name: 'guardianName', label: 'Parent / guardian name', requiredField: true),
        const FormFieldSpec(name: 'guardianRelation', label: 'Relation', requiredField: true),
        const FormFieldSpec(name: 'guardianPhone', label: 'Phone', type: FieldType.phone, requiredField: true),
        const FormFieldSpec(name: 'guardianEmail', label: 'Email', type: FieldType.email),
        const FormFieldSpec(name: 'note', label: 'Notes', type: FieldType.textarea),
      ],
      onSubmit: (v) async {
        await widget.session.call('createAdmission', [v]);
        appToast.success('Application recorded');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _rows,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Admissions',
            subtitle: '${_rows.length} applications',
            actions: [
              FilledButton.icon(onPressed: _newApplication, icon: const Icon(Icons.add, size: 16), label: const Text('New application')),
            ],
          ),
          PanelCard(
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: _rows,
              empty: const EmptyState(title: 'No admission applications yet'),
              cols: [
                TableCol(head: 'Applicant', lead: true, cell: (r) => Text(r['applicantName'] as String? ?? '')),
                TableCol(head: 'Class', cell: (r) => Text(r['classLabel'] as String? ?? '')),
                TableCol(head: 'Guardian', cell: (r) => Text('${r['guardianName'] ?? ''} · ${r['guardianPhone'] ?? ''}')),
                TableCol(head: 'Applied', cell: (r) => Text(Formatting.fmtDate(r['appliedOn'] as String?))),
                TableCol(head: 'Status', cell: (r) => StatusBadge(value: r['status'] as String? ?? '')),
                TableCol(
                  head: 'Actions',
                  cell: (r) {
                    final st = r['status'] as String? ?? '';
                    return Wrap(
                      spacing: 6,
                      children: [
                        if (st == 'applied') ...[
                          FilledButton(
                            onPressed: () => showConfirmDialog(
                              context,
                              title: 'Accept application?',
                              message: 'Accept ${r['applicantName']} for ${r['classLabel']}? You can enrol the student in the next step.',
                              confirmLabel: 'Accept',
                              onConfirm: () async {
                                await widget.session.call('setAdmissionStatus', [r['id'], 'accepted']);
                                appToast.success('Application accepted');
                                await _load();
                              },
                            ),
                            child: const Text('Accept'),
                          ),
                          OutlinedButton(
                            style: OutlinedButton.styleFrom(foregroundColor: KakshaColors.bad),
                            onPressed: () => showFormDialog(
                              context,
                              title: 'Reject application?',
                              intro: 'Mark ${r['applicantName']} as not accepted. You can reopen it later if needed.',
                              submitLabel: 'Reject application',
                              initial: const {'note': ''},
                              fields: const [
                                FormFieldSpec(name: 'note', label: 'Reason / office note', type: FieldType.textarea, maxLength: 250),
                              ],
                              onSubmit: (v) async {
                                await widget.session.call('setAdmissionStatus', [r['id'], 'rejected', v['note'] ?? '']);
                                appToast.warning('Application rejected');
                                await _load();
                              },
                            ),
                            child: const Text('Reject'),
                          ),
                        ],
                        if (st == 'rejected')
                          OutlinedButton(
                            onPressed: () => showConfirmDialog(
                              context,
                              title: 'Re-open application?',
                              message: 'Move ${r['applicantName']} back to Pending decision?',
                              confirmLabel: 'Re-open',
                              onConfirm: () async {
                                await widget.session.call('setAdmissionStatus', [r['id'], 'applied']);
                                appToast.success('Application re-opened');
                                await _load();
                              },
                            ),
                            child: const Text('Re-open'),
                          ),
                        if (st == 'accepted')
                          FilledButton(
                            onPressed: () async {
                              try {
                                await widget.session.call('enrollAdmission', [r['id']]);
                                appToast.success('Enrolled as active student');
                                await _load();
                              } catch (e) {
                                appToast.error(e.toString());
                              }
                            },
                            child: const Text('Enrol'),
                          ),
                        if (st == 'enrolled' && (r['studentId'] as String?) != null)
                          TextButton(
                            onPressed: () => context.go('/school-admin/students/${r['studentId']}'),
                            child: const Text('View student'),
                          ),
                      ],
                    );
                  },
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
