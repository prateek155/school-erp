import 'package:flutter/material.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';
import '../shared/shared_features.dart';

class AdminFeesScreen extends StatefulWidget {
  const AdminFeesScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminFeesScreen> createState() => _AdminFeesScreenState();
}

class _AdminFeesScreenState extends State<AdminFeesScreen> {
  List<Map<String, dynamic>> _invoices = [];
  List<Map<String, dynamic>> _classes = [];
  List<Map<String, dynamic>> _students = [];
  String _viewMode = 'students';
  String _classFilter = '';
  String _selectedStudentId = '';
  String _studentSearch = '';
  String _statusFilter = '';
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
        widget.session.call('listInvoices'),
        widget.session.call('reference'),
        widget.session.call('listStudents'),
      ]);
      final ref = Map<String, dynamic>.from(res[1] as Map);
      if (mounted) {
        final students = (res[2] as List<dynamic>)
            .where((s) => s['status'] == 'enrolled')
            .cast<Map<String, dynamic>>()
            .toList()
          ..sort((a, b) => (a['name'] as String? ?? '').compareTo(b['name'] as String? ?? ''));
        setState(() {
          _invoices = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
          _classes = ((ref['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
          _students = students;
          if (_selectedStudentId.isEmpty || !_students.any((s) => s['id'] == _selectedStudentId)) {
            _selectedStudentId = _students.isNotEmpty ? (_students.first['id'] as String) : '';
          }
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

  Future<void> _raiseInvoices({String? preselectStudentId}) async {
    final classOpts = [for (final c in _classes) FieldOption(value: c['id'] as String, label: c['label'] as String)];
    final stuOpts = [
      for (final s in _students) FieldOption(value: s['id'] as String, label: '${s['name']} (${s['classLabel']})'),
    ];
    final targetStudentId = preselectStudentId?.isNotEmpty == true
        ? preselectStudentId!
        : (_students.isNotEmpty ? _students.first['id'] as String : '');
    await showFormDialog(
      context,
      title: preselectStudentId != null ? 'Add student fee invoice' : 'Raise fee invoices',
      intro: 'Send a fee invoice to one student or a whole class. Student and paired parent portals sync immediately.',
      submitLabel: 'Raise invoices',
      initial: {
        'target': preselectStudentId != null ? 'student' : 'class',
        'classId': _classes.isNotEmpty ? _classes.first['id'] : '',
        'studentId': targetStudentId,
        'dueOn': Formatting.addDays(Formatting.todayIso(), 14),
      },
      fields: [
        const FormFieldSpec(
          name: 'target',
          label: 'Bill to',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'class', label: 'Whole class'),
            FieldOption(value: 'student', label: 'One student'),
          ],
        ),
        FormFieldSpec(
          name: 'classId',
          label: 'Class',
          type: FieldType.select,
          requiredField: true,
          showIf: (v) => v['target'] == 'class',
          options: classOpts,
        ),
        FormFieldSpec(
          name: 'studentId',
          label: 'Student',
          type: FieldType.select,
          requiredField: true,
          showIf: (v) => v['target'] == 'student',
          options: stuOpts,
        ),
        const FormFieldSpec(name: 'title', label: 'Fee description', requiredField: true, placeholder: 'e.g. Term 2 Tuition'),
        FormFieldSpec(
          name: 'amount',
          label: 'Total fee amount',
          type: FieldType.number,
          requiredField: true,
          validator: (v, _) {
            final n = double.tryParse((v ?? '').toString().trim());
            if (n == null || n <= 0) return 'Enter an amount greater than zero.';
            if (n > 10000000) return 'Enter an amount up to 10,000,000.';
            return null;
          },
        ),
        FormFieldSpec(
          name: 'dueOn',
          label: 'Due date',
          type: FieldType.date,
          requiredField: true,
          validator: (v, _) => (v is String && v.trim().compareTo(Formatting.todayIso()) < 0)
              ? 'Due date cannot be in the past.'
              : null,
        ),
      ],
      onSubmit: (v) async {
        final res = Map<String, dynamic>.from(await widget.session.call('createInvoices', [
          {...v, 'amount': double.tryParse('${v['amount']}') ?? 0}
        ]) as Map);
        appToast.success('${res['created'] ?? 1} invoice(s) raised and synced');
        await _load();
      },
    );
  }

  Future<void> _recordPayment(Map<String, dynamic> inv) async {
    final balance = ((inv['balance'] as num?) ?? 0).toDouble();
    await showFormDialog(
      context,
      title: 'Record payment / installment · ${inv['number']}',
      intro:
          '${inv['studentName']} · Remaining balance: ${Formatting.fmtMoney((inv['balance'] as num?) ?? 0)}. Enter full balance or a partial installment amount with its payment date.',
      submitLabel: 'Save payment slip',
      initial: {
        'amount': '${inv['balance'] ?? 0}',
        'paidOn': Formatting.todayIso(),
        'method': 'UPI',
        'note': '',
      },
      fields: [
        FormFieldSpec(
          name: 'amount',
          label: 'Amount received (full or partial slip)',
          type: FieldType.number,
          requiredField: true,
          hint: 'Enter partial installment now and record remaining amount on a later date.',
          validator: (v, _) {
            final n = double.tryParse((v ?? '').toString().trim());
            if (n == null || n <= 0) return 'Enter an amount greater than zero.';
            if (n > balance) return 'Amount cannot exceed the remaining balance (${Formatting.fmtMoney(balance)}).';
            return null;
          },
        ),
        FormFieldSpec(
          name: 'paidOn',
          label: 'Payment date',
          type: FieldType.date,
          requiredField: true,
          validator: (v, _) => (v is String && v.trim().compareTo(Formatting.todayIso()) > 0)
              ? 'Payment date cannot be in the future.'
              : null,
        ),
        const FormFieldSpec(
          name: 'method',
          label: 'Payment method',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'UPI', label: 'UPI'),
            FieldOption(value: 'Bank transfer', label: 'Bank transfer'),
            FieldOption(value: 'Card', label: 'Card'),
            FieldOption(value: 'Cash', label: 'Cash'),
            FieldOption(value: 'Cheque', label: 'Cheque'),
          ],
        ),
        const FormFieldSpec(name: 'note', label: 'Installment / slip note', maxLength: 200, placeholder: 'e.g. 1st installment / Balance cleared'),
      ],
      onSubmit: (v) async {
        await widget.session.call('recordPayment', [
          inv['id'],
          {...v, 'amount': double.tryParse('${v['amount']}') ?? 0}
        ]);
        appToast.success('Payment slip saved and synced to family portal');
        await _load();
      },
    );
  }

  List<Map<String, dynamic>> _paymentSlipsForInvoices(List<Map<String, dynamic>> list) {
    final slips = <Map<String, dynamic>>[];
    for (final inv in list) {
      if (inv['void'] == true) continue;
      final payments = ((inv['payments'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      for (final p in payments) {
        slips.add({
          ...p,
          'invoiceNumber': inv['number'],
          'invoiceTitle': inv['title'],
          'studentName': inv['studentName'],
        });
      }
    }
    slips.sort((a, b) => (b['paidOn'] as String? ?? '').compareTo(a['paidOn'] as String? ?? '')
        != 0
        ? (b['paidOn'] as String? ?? '').compareTo(a['paidOn'] as String? ?? '')
        : (b['receiptNo'] as String? ?? '').compareTo(a['receiptNo'] as String? ?? ''));
    return slips;
  }

  Widget _invoiceActions(Map<String, dynamic> i) {
    final canPay = i['void'] != true && ((i['balance'] as num?) ?? 0) > 0;
    final canVoid = i['void'] != true && ((i['payments'] as List<dynamic>?)?.isEmpty ?? true);
    return Wrap(
      spacing: 6,
      children: [
        OutlinedButton(
          onPressed: () => showInvoiceDialog(
            context,
            inv: i,
            student: {'name': i['studentName'] ?? '', 'classLabel': i['classLabel'] ?? '', 'admissionNo': i['admissionNo'] ?? ''},
            school: {'name': widget.session.me?.school?.name ?? '', 'address': widget.session.me?.school?.address ?? ''},
            extraAction: canPay ? FilledButton(onPressed: () { Navigator.of(context).pop(); _recordPayment(i); }, child: const Text('Record installment')) : null,
          ),
          child: const Text('View slips'),
        ),
        if (canPay) FilledButton(onPressed: () => _recordPayment(i), child: const Text('Pay / Slip')),
        if (canVoid)
          TextButton(
            style: TextButton.styleFrom(foregroundColor: KakshaColors.bad),
            onPressed: () => showConfirmDialog(
              context,
              title: 'Void invoice?',
              message: 'Void ${i['number']} for ${i['studentName']}?',
              confirmLabel: 'Void invoice',
              danger: true,
              onConfirm: () async {
                await widget.session.call('voidInvoice', [i['id']]);
                appToast.warning('Invoice voided');
                await _load();
              },
            ),
            child: const Text('Void'),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final active = _invoices.where((i) => i['void'] != true).toList();
    final billed = active.fold<num>(0, (a, i) => a + ((i['amount'] as num?) ?? 0));
    final collected = active.fold<num>(0, (a, i) => a + ((i['paid'] as num?) ?? 0));
    final outstanding = active.fold<num>(0, (a, i) => a + ((i['balance'] as num?) ?? 0));

    final matchingStudents = _students.where((s) {
      if (_classFilter.isNotEmpty && s['classId'] != _classFilter) return false;
      if (_studentSearch.isNotEmpty) {
        final q = _studentSearch.toLowerCase();
        final hay = '${s['name'] ?? ''} ${s['admissionNo'] ?? ''} ${s['classLabel'] ?? ''}'.toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();

    final effectiveStudentId = matchingStudents.any((s) => s['id'] == _selectedStudentId)
        ? _selectedStudentId
        : (matchingStudents.isNotEmpty ? matchingStudents.first['id'] as String : '');
    final selectedStudent = matchingStudents.where((s) => s['id'] == effectiveStudentId).firstOrNull;
    final studentInvoices = effectiveStudentId.isEmpty
        ? const <Map<String, dynamic>>[]
        : _invoices.where((i) => i['studentId'] == effectiveStudentId).toList();
    final activeStudentInvoices = studentInvoices.where((i) => i['void'] != true).toList();
    final stuBilled = activeStudentInvoices.fold<num>(0, (a, i) => a + ((i['amount'] as num?) ?? 0));
    final stuPaid = activeStudentInvoices.fold<num>(0, (a, i) => a + ((i['paid'] as num?) ?? 0));
    final stuBalance = activeStudentInvoices.fold<num>(0, (a, i) => a + ((i['balance'] as num?) ?? 0));
    final studentSlips = _paymentSlipsForInvoices(activeStudentInvoices);

    final filteredInvoices = _invoices.where((i) {
      if (_statusFilter.isNotEmpty && i['status'] != _statusFilter) return false;
      if (_search.isNotEmpty) {
        final q = _search.toLowerCase();
        final hay = '${i['number'] ?? ''} ${i['studentName'] ?? ''} ${i['title'] ?? ''} ${i['classLabel'] ?? ''}'.toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();

    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _invoices,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Fees & student ledger',
            subtitle: 'Manage per-student fees, split installment payments with payment dates, and sync read-only receipts to families',
            actions: [
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'students', icon: Icon(Icons.person_outline, size: 16), label: Text('Student ledger')),
                  ButtonSegment(value: 'invoices', icon: Icon(Icons.list_alt_outlined, size: 16), label: Text('All invoices')),
                ],
                selected: {_viewMode},
                onSelectionChanged: (s) => setState(() => _viewMode = s.first),
              ),
              FilledButton.icon(
                onPressed: () => _raiseInvoices(preselectStudentId: _viewMode == 'students' && effectiveStudentId.isNotEmpty ? effectiveStudentId : null),
                icon: const Icon(Icons.receipt_long_outlined, size: 16),
                label: Text(_viewMode == 'students' && selectedStudent != null ? 'Add fee for student' : 'Raise invoices'),
              ),
            ],
          ),
          FactGrid(
            items: [
              FactItem(label: 'School billed', value: Formatting.fmtMoney(billed)),
              FactItem(label: 'Collected', value: Formatting.fmtMoney(collected)),
              FactItem(label: 'Outstanding', value: Formatting.fmtMoney(outstanding)),
              FactItem(label: 'Overdue', value: '${active.where((i) => i['status'] == 'overdue').length}'),
            ],
          ),
          const SizedBox(height: 16),
          if (_viewMode == 'students') ...[
            PanelCard(
              child: Wrap(
                spacing: 12,
                runSpacing: 12,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  SizedBox(
                    width: 260,
                    child: TextField(
                      decoration: const InputDecoration(hintText: 'Search student or adm no…', prefixIcon: Icon(Icons.search, size: 18)),
                      onChanged: (v) => setState(() => _studentSearch = v),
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
                    width: 280,
                    fieldKey: ValueKey('stu_${effectiveStudentId}_${matchingStudents.length}'),
                    value: effectiveStudentId,
                    labelText: 'Select student',
                    items: [
                      if (matchingStudents.isEmpty) const DropdownMenuItem(value: '', child: Text('No enrolled students')),
                      for (final s in matchingStudents)
                        DropdownMenuItem(value: s['id'] as String, child: Text('${s['name']} · ${s['classLabel'] ?? ''} (${s['admissionNo'] ?? ''})')),
                    ],
                    onChanged: (v) => setState(() => _selectedStudentId = v ?? ''),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            if (selectedStudent == null)
              const PanelCard(child: EmptyState(title: 'Select or add an enrolled student to manage their fees'))
            else ...[
              PanelCard(
                title: '${selectedStudent['name']} (${selectedStudent['classLabel'] ?? ''} · Adm no. ${selectedStudent['admissionNo'] ?? ''})',
                actions: [
                  FilledButton.icon(
                    onPressed: () => _raiseInvoices(preselectStudentId: selectedStudent['id'] as String),
                    icon: const Icon(Icons.add, size: 16),
                    label: const Text('Add fee / invoice'),
                  ),
                ],
                child: FactGrid(
                  items: [
                    FactItem(label: 'Total fee billed', value: Formatting.fmtMoney(stuBilled)),
                    FactItem(label: 'Total paid', value: Formatting.fmtMoney(stuPaid)),
                    FactItem(label: 'Balance due', value: Formatting.fmtMoney(stuBalance)),
                    FactItem(label: 'Installment slips', value: '${studentSlips.length}'),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              PanelCard(
                title: 'Fee items & balance (Use Pay / Slip for full or partial installments)',
                flush: true,
                child: ResponsiveTable<Map<String, dynamic>>(
                  rows: studentInvoices,
                  empty: const EmptyState(title: 'No fees added for this student yet'),
                  cols: [
                    TableCol(head: 'Fee item', lead: true, cell: (i) => Text('${i['number']} · ${i['title']}')),
                    TableCol(head: 'Due date', cell: (i) => Text(Formatting.fmtDate(i['dueOn'] as String?))),
                    TableCol(head: 'Total fee', numeric: true, cell: (i) => Text(Formatting.fmtMoney((i['amount'] as num?) ?? 0))),
                    TableCol(head: 'Paid', numeric: true, cell: (i) => Text(Formatting.fmtMoney((i['paid'] as num?) ?? 0))),
                    TableCol(head: 'Balance', numeric: true, cell: (i) => Text(Formatting.fmtMoney((i['balance'] as num?) ?? 0))),
                    TableCol(head: 'Status', cell: (i) => StatusBadge(value: i['status'] as String? ?? '')),
                    TableCol(head: 'Actions', cell: _invoiceActions),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              PanelCard(
                title: 'Date-wise payment & installment history',
                flush: true,
                child: ResponsiveTable<Map<String, dynamic>>(
                  rows: studentSlips,
                  empty: const EmptyState(title: 'No installment payments recorded yet'),
                  cols: [
                    TableCol(head: 'Payment date', lead: true, cell: (p) => Text(Formatting.fmtDate(p['paidOn'] as String?))),
                    TableCol(head: 'Slip / Receipt no.', cell: (p) => Text(p['receiptNo'] as String? ?? '')),
                    TableCol(head: 'Fee item', cell: (p) => Text('${p['invoiceNumber']} · ${p['invoiceTitle']}')),
                    TableCol(head: 'Method', cell: (p) => Text(p['method'] as String? ?? '')),
                    TableCol(head: 'Amount paid', numeric: true, cell: (p) => Text(Formatting.fmtMoney((p['amount'] as num?) ?? 0))),
                    TableCol(head: 'Note', cell: (p) => Text(((p['note'] as String?) ?? '').isNotEmpty ? p['note'] as String : '—')),
                    TableCol(head: 'Recorded by', cell: (p) => Text(p['recordedBy'] as String? ?? '')),
                  ],
                ),
              ),
            ],
          ] else ...[
            PanelCard(
              child: Wrap(
                spacing: 12,
                runSpacing: 12,
                children: [
                  SizedBox(
                    width: 240,
                    child: TextField(
                      decoration: const InputDecoration(hintText: 'Search student, invoice no, title…', prefixIcon: Icon(Icons.search, size: 18)),
                      onChanged: (v) => setState(() => _search = v),
                    ),
                  ),
                  CompactSelect(
                    width: 190,
                    value: _statusFilter,
                    labelText: 'Status',
                    items: const [
                      DropdownMenuItem(value: '', child: Text('All invoices')),
                      DropdownMenuItem(value: 'due', child: Text('Due')),
                      DropdownMenuItem(value: 'partial', child: Text('Partial')),
                      DropdownMenuItem(value: 'overdue', child: Text('Overdue')),
                      DropdownMenuItem(value: 'paid', child: Text('Paid')),
                      DropdownMenuItem(value: 'void', child: Text('Void')),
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
                rows: filteredInvoices,
                empty: const EmptyState(title: 'No matching invoices'),
                cols: [
                  TableCol(head: 'Invoice', lead: true, cell: (i) => Text('${i['number']} · ${i['title']}')),
                  TableCol(head: 'Student', cell: (i) => Text('${i['studentName']} (${i['classLabel']})')),
                  TableCol(head: 'Due', cell: (i) => Text(Formatting.fmtDate(i['dueOn'] as String?))),
                  TableCol(head: 'Amount', numeric: true, cell: (i) => Text(Formatting.fmtMoney((i['amount'] as num?) ?? 0))),
                  TableCol(head: 'Paid', numeric: true, cell: (i) => Text(Formatting.fmtMoney((i['paid'] as num?) ?? 0))),
                  TableCol(head: 'Balance', numeric: true, cell: (i) => Text(Formatting.fmtMoney((i['balance'] as num?) ?? 0))),
                  TableCol(head: 'Status', cell: (i) => StatusBadge(value: i['status'] as String? ?? '')),
                  TableCol(head: 'Actions', cell: _invoiceActions),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class AdminNoticesScreen extends StatelessWidget {
  const AdminNoticesScreen({super.key, required this.session});
  final SessionController session;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const PageHeader(title: 'Notices', subtitle: 'Publish notices to staff and families (push notifications sent via FCM)'),
        NoticesPanel(session: session, manage: true),
      ],
    );
  }
}

class AdminRequestsScreen extends StatefulWidget {
  const AdminRequestsScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminRequestsScreen> createState() => _AdminRequestsScreenState();
}

class _AdminRequestsScreenState extends State<AdminRequestsScreen> {
  List<FieldOption> _students = [];
  bool _loading = true;
  String? _error;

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
      final list = (await widget.session.call('listStudents') as List<dynamic>).cast<Map<String, dynamic>>();
      if (mounted) {
        setState(() {
          _students = [
            for (final s in list.where((x) => x['status'] == 'enrolled'))
              FieldOption(value: s['id'] as String, label: '${s['name']} (${s['classLabel']})'),
          ];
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

  @override
  Widget build(BuildContext context) {
    return AsyncPanel<List<FieldOption>>(
      loading: _loading,
      error: _error,
      data: _students,
      onRetry: _load,
      builder: (students) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const PageHeader(title: 'Family & student requests', subtitle: 'View and reply to student and parent enquiries and update request status'),
          ThreadsPanel(
            session: widget.session,
            students: students,
            startLabel: 'Message student / parent',
            emptyHint: 'Student and parent requests appear here.',
          ),
        ],
      ),
    );
  }
}

class AdminReportsScreen extends StatefulWidget {
  const AdminReportsScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminReportsScreen> createState() => _AdminReportsScreenState();
}

class _AdminReportsScreenState extends State<AdminReportsScreen> {
  List<Map<String, dynamic>> _exams = [];
  String _selectedExamId = '';
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    if (widget.session.hasModule('exams')) {
      widget.session.call('listExams').then((res) {
        if (mounted) {
          final list = (res as List<dynamic>).cast<Map<String, dynamic>>();
          setState(() {
            _exams = list;
            if (list.isNotEmpty) _selectedExamId = list.first['id'] as String;
          });
        }
      }).catchError((_) {});
    }
  }

  Future<void> _export(String kind, [String? examId]) async {
    setState(() => _busy = true);
    try {
      final res = Map<String, dynamic>.from(await widget.session.call('exportData', [kind, ?examId]) as Map);
      final rows = ((res['rows'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      if (mounted) {
        await showCsvExportDialog(context, filename: res['filename'] as String? ?? '$kind.csv', rows: rows);
      }
    } catch (e) {
      appToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const PageHeader(title: 'Reports & CSV exports', subtitle: 'Generate downloadable CSV spreadsheets for school registers and ledgers'),
        Wrap(
          spacing: 14,
          runSpacing: 14,
          children: [
            _exportCard('Student directory', 'All students, roll numbers, classes, and linked guardians.', () => _export('students')),
            _exportCard('Guardian contacts', 'Parents and guardians with phone numbers and email addresses.', () => _export('guardians')),
            if (widget.session.hasModule('attendance'))
              _exportCard('Attendance summary', 'Cumulative attendance counts and percentages per student.', () => _export('attendance')),
            if (widget.session.hasModule('fees'))
              _exportCard('Fee ledger', 'All invoices, collected amounts, balances, and overdue statuses.', () => _export('invoices')),
          ],
        ),
        if (widget.session.hasModule('exams')) ...[
          const SizedBox(height: 16),
          PanelCard(
            title: 'Exam results CSV',
            child: Wrap(
              spacing: 12,
              runSpacing: 12,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                CompactSelect(
                  width: 260,
                  value: _selectedExamId.isEmpty ? null : _selectedExamId,
                  labelText: 'Exam',
                  items: [for (final e in _exams) DropdownMenuItem(value: e['id'] as String, child: Text(e['name'] as String))],
                  onChanged: (v) => setState(() => _selectedExamId = v ?? ''),
                ),
                FilledButton.icon(
                  onPressed: _busy || _selectedExamId.isEmpty ? null : () => _export('results', _selectedExamId),
                  icon: const Icon(Icons.download_outlined, size: 16),
                  label: const Text('Export results CSV'),
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }

  Widget _exportCard(String title, String body, VoidCallback onTap) {
    return SizedBox(
      width: 310,
      child: PanelCard(
        title: title,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(body, style: const TextStyle(fontSize: 13.5)),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: _busy ? null : onTap,
              icon: const Icon(Icons.download_outlined, size: 16),
              label: const Text('Export CSV'),
            ),
          ],
        ),
      ),
    );
  }
}
