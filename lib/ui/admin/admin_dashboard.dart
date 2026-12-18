import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';

class AdminDashboardScreen extends StatefulWidget {
  const AdminDashboardScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminDashboardScreen> createState() => _AdminDashboardScreenState();
}

class _AdminDashboardScreenState extends State<AdminDashboardScreen> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    widget.session.addListener(_onSessionChange);
    _load();
  }

  @override
  void dispose() {
    widget.session.removeListener(_onSessionChange);
    super.dispose();
  }

  int _lastPushSerial = 0;
  void _onSessionChange() {
    if (widget.session.pushSerial != _lastPushSerial) {
      _lastPushSerial = widget.session.pushSerial;
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.session.call('adminDashboard');
      if (mounted) {
        setState(() {
          _data = Map<String, dynamic>.from(res as Map);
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
    final d = _data;
    final att = d?['attendance'] as Map<String, dynamic>?;
    final fees = d?['fees'] as Map<String, dynamic>?;
    final upcoming = ((d?['upcoming'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final notices = ((d?['notices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final platformNotices = ((d?['platformNotices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final recent = ((d?['recent'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final attWaiting = ((att?['waiting'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: d,
      onRetry: _load,
      builder: (data) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          HeroBanner(
            eyebrow: 'School Administration',
            title: widget.session.me?.school?.name ?? 'School overview',
            subtitle: Formatting.fmtDate(Formatting.todayIso(), style: 'long'),
            actions: [
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.white,
                  backgroundColor: Colors.white.withValues(alpha: 0.1),
                  side: BorderSide(color: Colors.white.withValues(alpha: 0.25)),
                ),
                onPressed: _load,
                icon: const Icon(Icons.refresh, size: 16),
                label: const Text('Refresh'),
              ),
              FilledButton.icon(
                style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: const Color(0xFF0F172A)),
                onPressed: () => context.go('/admin/students'),
                icon: const Icon(Icons.person_add_outlined, size: 16),
                label: const Text('Students'),
              ),
            ],
          ),
          if (platformNotices.isNotEmpty) ...[
            PanelCard(
              title: 'Platform announcements (${platformNotices.length})',
              child: Column(
                children: [
                  for (final b in platformNotices)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.campaign_outlined, size: 20),
                      title: Text(b['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text('${b['body'] ?? ''}\nFrom ${b['createdBy'] ?? 'Platform'} · ${Formatting.fmtDateTime(b['createdAt'] as String?)}'),
                      trailing: const StatusBadge(value: 'platform', labelOverride: 'Platform'),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 16),
          ],
          FactGrid(
            items: [
              FactItem(
                label: 'Active students',
                value: '${data['students'] ?? 0}',
                onTap: () => context.go('/admin/students'),
              ),
              FactItem(
                label: 'Faculty / teachers',
                value: '${data['teachers'] ?? 0}',
                onTap: () => context.go('/admin/teachers'),
              ),
              FactItem(
                label: 'Classes',
                value: '${data['classes'] ?? 0}',
                onTap: () => context.go('/admin/classes'),
              ),
              FactItem(
                label: 'Waiting admissions',
                value: '${data['admissionsWaiting'] ?? 0}',
                onTap: () => context.go('/admin/admissions'),
              ),
            ],
          ),
          const SizedBox(height: 16),
          LayoutBuilder(
            builder: (context, constraints) {
              final twoCol = constraints.maxWidth >= 820;
              final attPanel = att == null
                  ? null
                  : PanelCard(
                      title: 'Attendance today',
                      actions: [
                        OutlinedButton(
                          onPressed: () => context.go('/admin/attendance'),
                          child: const Text('Open register'),
                        ),
                      ],
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (att['workingDay'] != true)
                            const CalloutBanner(
                              tone: BadgeTone.info,
                              message: 'Today is marked as a non-working day / holiday on the school calendar.',
                            )
                          else ...[
                            if (platformNotices.isNotEmpty) ...[
            PanelCard(
              title: 'Platform announcements (${platformNotices.length})',
              child: Column(
                children: [
                  for (final b in platformNotices)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.campaign_outlined, size: 20),
                      title: Text(b['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text('${b['body'] ?? ''}\nFrom ${b['createdBy'] ?? 'Platform'} · ${Formatting.fmtDateTime(b['createdAt'] as String?)}'),
                      trailing: const StatusBadge(value: 'platform', labelOverride: 'Platform'),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 16),
          ],
          FactGrid(
                              inset: true,
                              items: [
                                FactItem(label: 'Registers taken', value: '${att['taken'] ?? 0} / ${att['classes'] ?? 0}'),
                                FactItem(label: 'Present', value: '${att['present'] ?? 0}'),
                                FactItem(label: 'Absent', value: '${att['absent'] ?? 0}'),
                                FactItem(label: 'On leave', value: '${att['leave'] ?? 0}'),
                              ],
                            ),
                            if (attWaiting.isNotEmpty) ...[
                              const SizedBox(height: 12),
                              Text(
                                'Still waiting (${attWaiting.length})',
                                style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
                              ),
                              const SizedBox(height: 6),
                              Wrap(
                                spacing: 8,
                                runSpacing: 6,
                                children: [
                                  for (final c in attWaiting)
                                    Chip(
                                      label: Text('${c['label']} · ${c['classTeacher'] ?? 'Unassigned'}'),
                                      visualDensity: VisualDensity.compact,
                                    ),
                                ],
                              ),
                            ],
                          ],
                        ],
                      ),
                    );

              final feePanel = fees == null
                  ? null
                  : PanelCard(
                      title: 'Fee summary',
                      actions: [
                        OutlinedButton(
                          onPressed: () => context.go('/admin/fees'),
                          child: const Text('Open fees'),
                        ),
                      ],
                      child: FactGrid(
                        inset: true,
                        items: [
                          FactItem(label: 'Billed', value: Formatting.fmtMoney((fees['billed'] as num?) ?? 0)),
                          FactItem(label: 'Collected', value: Formatting.fmtMoney((fees['collected'] as num?) ?? 0)),
                          FactItem(label: 'Outstanding', value: Formatting.fmtMoney((fees['outstanding'] as num?) ?? 0)),
                          FactItem(label: 'Overdue invoices', value: '${fees['overdue'] ?? 0}'),
                        ],
                      ),
                    );

              if (attPanel == null && feePanel == null) return const SizedBox.shrink();
              if (twoCol && attPanel != null && feePanel != null) {
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(child: attPanel),
                    const SizedBox(width: 16),
                    Expanded(child: feePanel),
                  ],
                );
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ?attPanel,
                  if (attPanel != null && feePanel != null) const SizedBox(height: 16),
                  ?feePanel,
                ],
              );
            },
          ),
          const SizedBox(height: 16),
          LayoutBuilder(
            builder: (context, constraints) {
              final twoCol = constraints.maxWidth >= 820;
              final upcomingPanel = PanelCard(
                title: 'Upcoming calendar',
                actions: [
                  OutlinedButton(
                    onPressed: () => context.go('/admin/calendars'),
                    child: const Text('Calendars'),
                  ),
                ],
                child: upcoming.isEmpty
                    ? const EmptyState(title: 'Nothing upcoming', subtitle: 'No events scheduled ahead.')
                    : Column(
                        children: [
                          for (final ev in upcoming)
                            ListTile(
                              dense: true,
                              contentPadding: EdgeInsets.zero,
                              title: Text(ev['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
                              subtitle: Text('${Formatting.fmtDate(ev['date'] as String?)} · ${ev['calendar'] ?? 'school'}'),
                              trailing: StatusBadge(value: ev['kind'] as String? ?? 'event'),
                            ),
                        ],
                      ),
              );

              final noticePanel = widget.session.hasModule('communication')
                  ? PanelCard(
                      title: 'Recent notices',
                      actions: [
                        OutlinedButton(
                          onPressed: () => context.go('/admin/notices'),
                          child: const Text('All notices'),
                        ),
                      ],
                      child: notices.isEmpty
                          ? const EmptyState(title: 'No notices posted', subtitle: 'Post a notice to notify families and staff.')
                          : Column(
                              children: [
                                for (final n in notices)
                                  ListTile(
                                    dense: true,
                                    contentPadding: EdgeInsets.zero,
                                    title: Text(n['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
                                    subtitle: Text('${n['audience'] ?? 'all'} · ${Formatting.fmtDateTime(n['createdAt'] as String?)}'),
                                  ),
                              ],
                            ),
                    )
                  : null;

              if (twoCol && noticePanel != null) {
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(child: upcomingPanel),
                    const SizedBox(width: 16),
                    Expanded(child: noticePanel),
                  ],
                );
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  upcomingPanel,
                  if (noticePanel != null) ...[const SizedBox(height: 16), noticePanel],
                ],
              );
            },
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Recent changes',
            actions: [
              OutlinedButton(
                onPressed: () => context.go('/admin/audit'),
                child: const Text('Full audit log'),
              ),
            ],
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: recent,
              empty: const EmptyState(title: 'No recent activity', subtitle: 'School changes will appear here.'),
              cols: [
                TableCol(head: 'When', cell: (r) => Text(Formatting.fmtDateTime(r['at'] as String?))),
                TableCol(head: 'Who', lead: true, cell: (r) => Text(r['actorName'] as String? ?? '—')),
                TableCol(head: 'Action', cell: (r) => StatusBadge(value: r['action'] as String? ?? '')),
                TableCol(head: 'Detail', cell: (r) => Text(r['detail'] as String? ?? '—')),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
