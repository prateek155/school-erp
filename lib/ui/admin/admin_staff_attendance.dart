import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';

class AdminStaffAttendanceScreen extends StatefulWidget {
  const AdminStaffAttendanceScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminStaffAttendanceScreen> createState() => _AdminStaffAttendanceScreenState();
}

class _AdminStaffAttendanceScreenState extends State<AdminStaffAttendanceScreen> {
  final String _from = Formatting.addDays(Formatting.todayIso(), -30);
  final String _to = Formatting.todayIso();
  Map<String, dynamic>? _report;
  List<Map<String, dynamic>> _requests = [];
  List<Map<String, dynamic>> _kiosks = [];
  String? _error;
  bool _loading = true;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (mounted) _load(silent: true);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    if (!silent) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final futures = <Future<dynamic>>[
        widget.session.call('staffAttendanceReport', [{'from': _from, 'to': _to}]),
        widget.session.call('listStaffRequests'),
      ];
      final faceOn = widget.session.hasModule('face_attendance');
      if (faceOn) futures.add(widget.session.call('listKioskDevices'));
      final res = await Future.wait(futures);
      if (mounted) {
        setState(() {
          _report = Map<String, dynamic>.from(res[0] as Map);
          _requests = (res[1] as List<dynamic>).cast<Map<String, dynamic>>();
          _kiosks = faceOn ? (res[2] as List<dynamic>).cast<Map<String, dynamic>>() : [];
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted && !silent) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  Future<void> _markManual([String? preselectedTeacherId]) async {
    final rows = ((_report?['rows'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    if (rows.isEmpty) {
      appToast.warning('Add active teachers first.');
      return;
    }
    await showFormDialog(
      context,
      title: 'Mark staff attendance',
      initial: {
        'teacherId': preselectedTeacherId ?? rows.first['teacherId'],
        'date': Formatting.todayIso(),
        'status': 'present',
        'session': 'full',
        'note': '',
      },
      submitLabel: 'Save record',
      fields: [
        FormFieldSpec(
          name: 'teacherId',
          label: 'Teacher',
          type: FieldType.select,
          requiredField: true,
          options: [for (final r in rows) FieldOption(value: r['teacherId'] as String, label: '${r['name']} (${r['employeeNo']})')],
        ),
        const FormFieldSpec(name: 'date', label: 'Date', type: FieldType.date, requiredField: true),
        const FormFieldSpec(
          name: 'status',
          label: 'Status',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'present', label: 'Present'),
            FieldOption(value: 'half_day', label: 'Half-day'),
            FieldOption(value: 'late', label: 'Late'),
            FieldOption(value: 'early_leave', label: 'Early leave'),
            FieldOption(value: 'leave', label: 'Leave'),
            FieldOption(value: 'absent', label: 'Absent'),
            FieldOption(value: 'holiday', label: 'Holiday'),
          ],
        ),
        const FormFieldSpec(
          name: 'session',
          label: 'Half-day session',
          type: FieldType.select,
          showIf: _isHalfDay,
          options: [
            FieldOption(value: 'morning', label: 'Morning'),
            FieldOption(value: 'afternoon', label: 'Afternoon'),
          ],
        ),
        const FormFieldSpec(name: 'note', label: 'Note', type: FieldType.textarea),
      ],
      onSubmit: (v) async {
        await widget.session.call('markStaffAttendance', [
          {
            'teacherId': v['teacherId'],
            'date': v['date'],
            'status': v['status'],
            'session': v['status'] == 'half_day' ? (v['session'] == 'afternoon' ? 'afternoon' : 'morning') : 'full',
            'note': v['note'] ?? '',
          }
        ]);
        appToast.success('Staff attendance recorded');
        await _load();
      },
    );
  }

  static bool _isHalfDay(Map<String, dynamic> v) => v['status'] == 'half_day';

  Future<void> _decideRequest(Map<String, dynamic> req, String decision) async {
    await showFormDialog(
      context,
      title: '${decision == 'approved' ? 'Approve' : 'Refuse'} half-day · ${req['teacherName']}',
      intro: '${Formatting.fmtDate(req['date'] as String?)} (${req['session']}) · Reason: ${req['reason']}',
      initial: const {'note': ''},
      submitLabel: decision == 'approved' ? 'Approve request' : 'Refuse request',
      fields: const [FormFieldSpec(name: 'note', label: 'Decision note', type: FieldType.textarea, maxLength: 250)],
      onSubmit: (v) async {
        await widget.session.call('decideStaffRequest', [req['id'], decision, v['note'] ?? '']);
        appToast.success('Request $decision and teacher notified');
        await _load();
      },
    );
  }

  Future<void> _addKiosk() async {
    await showFormDialog(
      context,
      title: 'Pair new face attendance kiosk',
      intro: 'Issues a one-time pairing code for the camera agent and a kiosk key for the reception browser.',
      initial: const {'name': '', 'location': ''},
      submitLabel: 'Create kiosk',
      fields: const [
        FormFieldSpec(name: 'name', label: 'Kiosk name', requiredField: true, placeholder: 'e.g. Main Staff Room Tablet'),
        FormFieldSpec(name: 'location', label: 'Location', placeholder: 'e.g. Reception Ground Floor'),
      ],
      onSubmit: (v) async {
        final res = Map<String, dynamic>.from(await widget.session.call('createKioskDevice', [v]) as Map);
        appToast.success('Kiosk created — save the pairing code and kiosk link now');
        if (mounted) await _showKioskSecrets(res);
        await _load();
      },
    );
  }

  Future<void> _showKioskSecrets(Map<String, dynamic> res) {
    final pairingCode = res['pairingCode'] as String? ?? '';
    final kioskKey = res['kioskKey'] as String? ?? '';
    final dev = (res['device'] as Map<String, dynamic>?) ?? {};
    final kioskRoute = '/kiosk?key=$kioskKey';
    return showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Kiosk setup codes · ${dev['name'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
        content: SizedBox(
          width: 480,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const CalloutBanner(
                tone: BadgeTone.warn,
                message: 'Copy these one-time setup secrets now. They are stored hashed on the server and will not be shown again.',
              ),
              const SizedBox(height: 12),
              DetailList(
                items: [
                  ('Agent pairing code', pairingCode),
                  ('Kiosk key', kioskKey),
                  ('Kiosk link path', kioskRoute),
                  ('Pairing expires', Formatting.fmtDateTime(res['pairingExpiresAt'] as String?)),
                ],
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: [
                  OutlinedButton.icon(
                    onPressed: () {
                      Clipboard.setData(ClipboardData(text: pairingCode));
                      appToast.info('Pairing code copied');
                    },
                    icon: const Icon(Icons.copy, size: 15),
                    label: const Text('Copy pairing code'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () {
                      Clipboard.setData(ClipboardData(text: kioskRoute));
                      appToast.info('Kiosk link path copied');
                    },
                    icon: const Icon(Icons.link, size: 15),
                    label: const Text('Copy kiosk link'),
                  ),
                ],
              ),
            ],
          ),
        ),
        actions: [FilledButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Done'))],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final summary = (_report?['summary'] as Map<String, dynamic>?) ?? {};
    final staffRows = ((_report?['rows'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final pendingReqs = _requests.where((r) => r['status'] == 'pending').toList();

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _report,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: widget.session.hasModule('face_attendance') ? 'Staff attendance & kiosks' : 'Staff attendance',
            subtitle: '${Formatting.fmtDate(_from)} – ${Formatting.fmtDate(_to)}',
            actions: [
              OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh, size: 16), label: const Text('Refresh')),
              FilledButton.icon(onPressed: () => _markManual(), icon: const Icon(Icons.edit_calendar_outlined, size: 16), label: const Text('Mark attendance')),
            ],
          ),
          FactGrid(
            items: [
              FactItem(label: 'Present days', value: '${summary['present'] ?? 0}'),
              FactItem(label: 'Half-days', value: '${summary['halfDay'] ?? 0}'),
              FactItem(label: 'Leave / Absent', value: '${(summary['leave'] ?? 0) + (summary['absent'] ?? 0)}'),
              FactItem(label: 'Pending half-days', value: '${pendingReqs.length}'),
            ],
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Half-day & leave requests',
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: _requests,
              empty: const EmptyState(title: 'No staff requests'),
              cols: [
                TableCol(head: 'Teacher', lead: true, cell: (r) => Text('${r['teacherName']} (${r['employeeNo']})')),
                TableCol(head: 'Date & session', cell: (r) => Text('${Formatting.fmtDate(r['date'] as String?)} · ${r['session']}')),
                TableCol(head: 'Reason', cell: (r) => Text(r['reason'] as String? ?? '')),
                TableCol(head: 'Status', cell: (r) => StatusBadge(value: r['status'] as String? ?? '')),
                TableCol(
                  head: 'Decision',
                  cell: (r) => r['status'] == 'pending'
                      ? Wrap(
                          spacing: 6,
                          children: [
                            FilledButton(onPressed: () => _decideRequest(r, 'approved'), child: const Text('Approve')),
                            OutlinedButton(onPressed: () => _decideRequest(r, 'rejected'), child: const Text('Refuse')),
                          ],
                        )
                      : Text((r['decidedBy'] as String?)?.isNotEmpty == true ? 'By ${r['decidedBy']}' : '—'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Staff summary (${Formatting.fmtDate(_from)} – ${Formatting.fmtDate(_to)})',
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: staffRows,
              empty: const EmptyState(title: 'No active teachers'),
              cols: [
                TableCol(head: 'Teacher', lead: true, cell: (r) => Text('${r['name']} (${r['employeeNo']})')),
                TableCol(
                  head: 'Today',
                  cell: (r) {
                    final td = r['today'] as Map<String, dynamic>?;
                    if (td == null) return const StatusBadge(value: 'waiting', labelOverride: 'Not marked');
                    return StatusBadge(value: td['status'] as String? ?? 'present');
                  },
                ),
                TableCol(
                  head: 'Period %',
                  numeric: true,
                  cell: (r) {
                    final sm = (r['summary'] as Map<String, dynamic>?) ?? {};
                    return Text(sm['percent'] != null ? '${sm['percent']}%' : '—');
                  },
                ),
                if (widget.session.hasModule('face_attendance'))
                  TableCol(
                    head: 'Face enrolled',
                    cell: (r) => StatusBadge(value: r['faceEnrolled'] == true ? 'active' : 'off', labelOverride: r['faceEnrolled'] == true ? 'Enrolled' : 'No'),
                  ),
                TableCol(head: '', cell: (r) => TextButton(onPressed: () => _markManual(r['teacherId'] as String), child: const Text('Mark'))),
              ],
            ),
          ),
          if (widget.session.hasModule('face_attendance')) ...[
            const SizedBox(height: 16),
            PanelCard(
              title: 'Paired face attendance kiosks',
              actions: [FilledButton.icon(onPressed: _addKiosk, icon: const Icon(Icons.add_a_photo_outlined, size: 16), label: const Text('Add kiosk'))],
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: _kiosks,
                empty: const EmptyState(title: 'No kiosks paired yet', subtitle: 'Add a kiosk to enable teacher face check-in.'),
                cols: [
                  TableCol(head: 'Kiosk', lead: true, cell: (k) => Text('${k['name']}${((k['location'] as String?) ?? '').isNotEmpty ? ' · ${k['location']}' : ''}')),
                  TableCol(
                    head: 'State',
                    cell: (k) => k['status'] == 'revoked'
                        ? const StatusBadge(value: 'suspended', labelOverride: 'Revoked')
                        : StatusBadge(value: k['online'] == true ? 'active' : 'waiting', labelOverride: k['online'] == true ? 'Online' : 'Offline'),
                  ),
                  TableCol(head: 'Camera', cell: (k) => Text('${k['cameraStatus'] ?? 'unknown'}')),
                  TableCol(
                    head: 'Actions',
                    cell: (k) {
                      if (k['status'] == 'revoked') return Text('Revoked by ${k['revokedBy'] ?? ''}', style: const TextStyle(fontSize: 12.5, color: KakshaColors.muted));
                      return Wrap(
                        spacing: 6,
                        children: [
                          OutlinedButton(
                            onPressed: () => showConfirmDialog(
                              context,
                              title: 'Rotate kiosk codes?',
                              message: 'This invalidates the existing agent token and kiosk link for ${k['name']}.',
                              confirmLabel: 'Rotate codes',
                              onConfirm: () async {
                                final res = Map<String, dynamic>.from(await widget.session.call('rotateKioskDeviceCodes', [k['id']]) as Map);
                                appToast.success('New kiosk codes generated');
                                if (mounted) await _showKioskSecrets(res);
                                await _load();
                              },
                            ),
                            child: const Text('Rotate codes'),
                          ),
                          OutlinedButton(
                            onPressed: () => showConfirmDialog(
                              context,
                              title: 'Revoke kiosk?',
                              message: 'Revoke ${k['name']} permanently? Teachers will no longer be able to check in using this kiosk.',
                              confirmLabel: 'Revoke kiosk',
                              danger: true,
                              onConfirm: () async {
                                await widget.session.call('revokeKioskDevice', [k['id']]);
                                appToast.warning('Kiosk revoked');
                                await _load();
                              },
                            ),
                            child: const Text('Revoke', style: TextStyle(color: KakshaColors.bad)),
                          ),
                        ],
                      );
                    },
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}
