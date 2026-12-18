import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';

class FacultyMyAttendanceScreen extends StatefulWidget {
  const FacultyMyAttendanceScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<FacultyMyAttendanceScreen> createState() => _FacultyMyAttendanceScreenState();
}

class _FacultyMyAttendanceScreenState extends State<FacultyMyAttendanceScreen> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _loading = true;
  bool _consent = false;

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
      final res = Map<String, dynamic>.from(await widget.session.call('myStaffAttendance', [widget.session.kioskKey]) as Map);
      if (mounted) {
        setState(() {
          _data = res;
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

  Future<void> _requestHalfDay() async {
    await showFormDialog(
      context,
      title: 'Request half-day leave',
      intro: 'Your school administrator will be notified via push notification to review this request.',
      submitLabel: 'Submit request',
      initial: {'date': Formatting.todayIso(), 'session': 'morning', 'reason': ''},
      fields: const [
        FormFieldSpec(name: 'date', label: 'Date', type: FieldType.date, requiredField: true),
        FormFieldSpec(
          name: 'session',
          label: 'Half-day session',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'morning', label: 'Morning'),
            FieldOption(value: 'afternoon', label: 'Afternoon'),
          ],
        ),
        FormFieldSpec(name: 'reason', label: 'Reason', type: FieldType.textarea, requiredField: true),
      ],
      onSubmit: (v) async {
        await widget.session.call('requestStaffHalfDay', [v]);
        appToast.success('Half-day request submitted');
        await _load();
      },
    );
  }

  Future<void> _startFaceCheck(String purpose) async {
    try {
      final job = Map<String, dynamic>.from(await widget.session.call('staffFaceRequest', [
        {'kioskKey': widget.session.kioskKey, 'purpose': purpose, if (purpose == 'enroll') 'consent': _consent}
      ]) as Map);
      if (!mounted) return;
      await _showFaceJobModal(job);
      await _load();
    } catch (e) {
      appToast.error(e.toString());
    }
  }

  Future<void> _showFaceJobModal(Map<String, dynamic> initialJob) async {
    var job = initialJob;
    Timer? poller;
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setStateDialog) {
          poller ??= Timer.periodic(const Duration(seconds: 1), (_) async {
            final status = job['status'] as String? ?? '';
            if (status == 'completed' || status == 'failed' || status == 'cancelled') {
              poller?.cancel();
              return;
            }
            try {
              final next = Map<String, dynamic>.from(await widget.session.call('staffFaceJob', [job['id'], widget.session.kioskKey]) as Map);
              if (ctx.mounted) setStateDialog(() => job = next);
            } catch (_) {}
          });

          final status = job['status'] as String? ?? 'pending';
          final done = status == 'completed' || status == 'failed' || status == 'cancelled';
          return AlertDialog(
            title: Text('School Kiosk · ${job['deviceName'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
            content: SizedBox(
              width: 440,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Text('Status: ', style: TextStyle(fontWeight: FontWeight.w600)),
                      StatusBadge(value: status),
                    ],
                  ),
                  const SizedBox(height: 12),
                  CalloutBanner(
                    tone: status == 'completed'
                        ? BadgeTone.ok
                        : (status == 'failed' || status == 'cancelled')
                            ? BadgeTone.bad
                            : BadgeTone.info,
                    message: status == 'completed'
                        ? 'Face verification completed cleanly.'
                        : (status == 'failed' || status == 'cancelled')
                            ? ((job['error'] as String?)?.isNotEmpty == true ? job['error'] as String : 'Face check did not complete.')
                            : '${job['instruction'] ?? 'Look at the school kiosk camera.'}\nSeconds left: ${((job['expiresInMs'] as num?) ?? 0) ~/ 1000}s',
                  ),
                ],
              ),
            ),
            actions: [
              if (!done)
                OutlinedButton(
                  onPressed: () async {
                    try {
                      await widget.session.call('staffFaceCancel', [job['id'], widget.session.kioskKey]);
                      poller?.cancel();
                      if (ctx.mounted) Navigator.of(ctx).pop();
                    } catch (e) {
                      appToast.error(e.toString());
                    }
                  },
                  child: const Text('Cancel'),
                )
              else
                FilledButton(
                  onPressed: () {
                    poller?.cancel();
                    Navigator.of(ctx).pop();
                  },
                  child: const Text('Close'),
                ),
            ],
          );
        },
      ),
    );
    poller?.cancel();
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    final summary = (d?['summary'] as Map<String, dynamic>?) ?? {};
    final todayRec = d?['todayRecord'] as Map<String, dynamic>?;
    final records = ((d?['records'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final requests = ((d?['requests'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final faceEnabled = d?['faceEnabled'] == true;
    final face = (d?['face'] as Map<String, dynamic>?) ?? {};
    final kiosk = (d?['kiosk'] as Map<String, dynamic>?) ?? {};
    final enrolled = face['enrolled'] == true;

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: d,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'My attendance',
            subtitle: 'Last 90 days · ${Formatting.fmtDate(Formatting.todayIso(), style: 'long')}',
            actions: [
              OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh, size: 16), label: const Text('Refresh')),
              FilledButton.icon(
                onPressed: _requestHalfDay,
                icon: const Icon(Icons.event_busy_outlined, size: 16),
                label: const Text('Request half-day'),
              ),
            ],
          ),
          FactGrid(
            items: [
              FactItem(label: 'Attendance %', value: summary['percent'] != null ? '${summary['percent']}%' : '—'),
              FactItem(label: 'Present days', value: '${summary['present'] ?? 0}'),
              FactItem(label: 'Half-days', value: '${summary['halfDay'] ?? 0}'),
              FactItem(label: 'Leave / Absent', value: '${(summary['leave'] ?? 0) + (summary['absent'] ?? 0)}'),
            ],
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Today (${Formatting.fmtDate(d?['today'] as String?)})',
            child: todayRec == null
                ? const Text('No attendance marked for today yet.', style: TextStyle(color: KakshaColors.muted))
                : DetailList(
                    items: [
                      ('Status', '${todayRec['status']} (${todayRec['session']})'),
                      ('Check in', Formatting.fmtDateTime(todayRec['checkInAt'] as String?)),
                      ('Check out', Formatting.fmtDateTime(todayRec['checkOutAt'] as String?)),
                      ('Method', '${todayRec['method'] ?? 'manual'}'),
                    ],
                  ),
          ),
          if (faceEnabled) ...[
            const SizedBox(height: 16),
            PanelCard(
              title: 'Kiosk face attendance',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (kiosk['available'] != true)
                    CalloutBanner(tone: BadgeTone.info, message: kiosk['reason'] as String? ?? 'Kiosk not paired on this browser.')
                  else if (kiosk['online'] != true)
                    CalloutBanner(tone: BadgeTone.warn, message: kiosk['reason'] as String? ?? 'Paired kiosk camera agent is currently offline.')
                  else ...[
                    CalloutBanner(
                      tone: BadgeTone.ok,
                      message: 'Connected to ${kiosk['name']} (${kiosk['location'] ?? 'School kiosk'}). Ready for live liveness check.',
                    ),
                    const SizedBox(height: 12),
                    if (!enrolled) ...[
                      CheckboxListTile(
                        value: _consent,
                        onChanged: (v) => setState(() => _consent = v ?? false),
                        title: const Text('I consent to storing my encrypted facial embedding for school check-in (no raw photos stored).', style: TextStyle(fontSize: 13.5)),
                        controlAffinity: ListTileControlAffinity.leading,
                        contentPadding: EdgeInsets.zero,
                      ),
                      FilledButton.icon(
                        onPressed: _consent ? () => _startFaceCheck('enroll') : null,
                        icon: const Icon(Icons.face_outlined, size: 16),
                        label: const Text('Set up face attendance'),
                      ),
                    ] else
                      Wrap(
                        spacing: 10,
                        runSpacing: 10,
                        children: [
                          if (todayRec?['checkInAt'] == null)
                            FilledButton.icon(
                              onPressed: () => _startFaceCheck('check_in'),
                              icon: const Icon(Icons.login, size: 16),
                              label: const Text('Check in with face'),
                            ),
                          if (todayRec?['checkInAt'] != null && todayRec?['checkOutAt'] == null)
                            FilledButton.icon(
                              onPressed: () => _startFaceCheck('check_out'),
                              icon: const Icon(Icons.logout, size: 16),
                              label: const Text('Check out with face'),
                            ),
                          OutlinedButton(
                            onPressed: () => showConfirmDialog(
                              context,
                              title: 'Delete saved face data?',
                              message: 'Remove your face attendance template from Kaksha ERP?',
                              confirmLabel: 'Delete face data',
                              danger: true,
                              onConfirm: () async {
                                await widget.session.call('staffFaceDelete');
                                appToast.info('Face data removed');
                                await _load();
                              },
                            ),
                            child: const Text('Remove my face data'),
                          ),
                        ],
                      ),
                  ],
                ],
              ),
            ),
          ],
          if (requests.isNotEmpty) ...[
            const SizedBox(height: 16),
            PanelCard(
              title: 'Pending half-day requests',
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: requests,
                empty: const SizedBox.shrink(),
                cols: [
                  TableCol(head: 'Date', lead: true, cell: (r) => Text(Formatting.fmtDate(r['date'] as String?))),
                  TableCol(head: 'Session', cell: (r) => Text('${r['session']}')),
                  TableCol(head: 'Reason', cell: (r) => Text(r['reason'] as String? ?? '')),
                  TableCol(head: 'Status', cell: (r) => StatusBadge(value: r['status'] as String? ?? 'pending')),
                ],
              ),
            ),
          ],
          const SizedBox(height: 16),
          PanelCard(
            title: 'Attendance log',
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: records,
              empty: const EmptyState(title: 'No attendance records in the last 90 days'),
              cols: [
                TableCol(head: 'Date', lead: true, cell: (r) => Text(Formatting.fmtDate(r['date'] as String?))),
                TableCol(head: 'Status', cell: (r) => StatusBadge(value: r['status'] as String? ?? '')),
                TableCol(head: 'Session', cell: (r) => Text('${r['session'] ?? 'full'}')),
                TableCol(head: 'Check in / out', cell: (r) => Text('${Formatting.fmtDateTime(r['checkInAt'] as String?)} / ${Formatting.fmtDateTime(r['checkOutAt'] as String?)}')),
                TableCol(head: 'Method', cell: (r) => Text('${r['method'] ?? 'manual'}')),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
