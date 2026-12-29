import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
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
  int _lastPushSerial = 0;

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
    final school = widget.session.me?.school;
    final att = d?['attendance'] as Map<String, dynamic>?;
    final fees = d?['fees'] as Map<String, dynamic>?;
    final upcoming = ((d?['upcoming'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final notices = ((d?['notices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final platformNotices = ((d?['platformNotices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final recent = ((d?['recent'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final attWaiting = ((att?['waiting'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final compact = MediaQuery.sizeOf(context).width < 600;

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: d,
      onRetry: _load,
      skeleton: const DashboardSkeleton(),
      builder: (data) {
        final shortcuts = <_OfficeShortcut>[
          const _OfficeShortcut(icon: Icons.school_outlined, label: 'Students', route: '/school-admin/students', tone: Color(0xFF0F766E)),
          const _OfficeShortcut(icon: Icons.family_restroom_outlined, label: 'Pair Parents', route: '/school-admin/guardians', tone: Color(0xFF0369A1)),
          const _OfficeShortcut(icon: Icons.person_outline, label: 'Faculty', route: '/school-admin/teachers', tone: Color(0xFF6D28D9)),
          if (widget.session.hasModule('attendance'))
            const _OfficeShortcut(icon: Icons.fact_check_outlined, label: 'Attendance', route: '/school-admin/attendance', tone: Color(0xFF047857)),
          if (widget.session.hasModule('fees'))
            const _OfficeShortcut(icon: Icons.payments_outlined, label: 'Student Fees', route: '/school-admin/fees', tone: Color(0xFFB45309)),
          if (widget.session.hasModule('timetable'))
            const _OfficeShortcut(icon: Icons.calendar_view_week_outlined, label: 'Timetable', route: '/school-admin/timetable', tone: Color(0xFF4338CA)),
          if (widget.session.hasModule('attendance'))
            const _OfficeShortcut(icon: Icons.badge_outlined, label: 'Staff Att.', route: '/school-admin/staff-attendance', tone: Color(0xFF0F766E)),
          if (widget.session.hasModule('communication'))
            const _OfficeShortcut(icon: Icons.campaign_outlined, label: 'Post Notice', route: '/school-admin/notices', tone: Color(0xFFBE185D)),
        ];

        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // 1. Campus Branded Emerald Header (Distinct School Office Identity)
            Container(
              padding: EdgeInsets.all(compact ? 18 : 26),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(18),
                gradient: const LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [Color(0xFF064E3B), Color(0xFF0F766E), Color(0xFF047857)],
                ),
                boxShadow: const [
                  BoxShadow(color: Color(0x1E064E3B), blurRadius: 24, offset: Offset(0, 10)),
                ],
              ),
              child: Wrap(
                spacing: 18,
                runSpacing: 16,
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 660),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        SchoolLogo(logo: school?.logo, size: compact ? 48 : 58, borderRadius: 12),
                        const SizedBox(width: 16),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                                decoration: BoxDecoration(
                                  color: Colors.white.withValues(alpha: 0.16),
                                  borderRadius: BorderRadius.circular(999),
                                ),
                                child: Text(
                                  'SCHOOL PRINCIPAL & OFFICE DESK · ${school?.code ?? ''}',
                                  style: const TextStyle(color: Color(0xFFD1FAE5), fontSize: 11, fontWeight: FontWeight.w700, letterSpacing: 0.6),
                                ),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                school?.name ?? 'School Workspace',
                                style: TextStyle(color: Colors.white, fontSize: compact ? 20 : 25, fontWeight: FontWeight.w800, height: 1.15),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                '${Formatting.fmtDate(Formatting.todayIso(), style: 'long')}'
                                '${(school?.city.isNotEmpty ?? false) ? ' · ${school!.city}' : ''}'
                                '${(school?.principal.isNotEmpty ?? false) ? ' · Principal: ${school!.principal}' : ''}',
                                style: const TextStyle(color: Color(0xFFA7F3D0), fontSize: 13.5),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          foregroundColor: Colors.white,
                          backgroundColor: Colors.white.withValues(alpha: 0.1),
                          side: BorderSide(color: Colors.white.withValues(alpha: 0.28)),
                        ),
                        onPressed: _load,
                        icon: const Icon(Icons.refresh, size: 16),
                        label: const Text('Refresh'),
                      ),
                      FilledButton.icon(
                        style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: const Color(0xFF064E3B)),
                        onPressed: () => context.go('/school-admin/students'),
                        icon: const Icon(Icons.person_add_outlined, size: 16),
                        label: const Text('Students'),
                      ),
                      if (widget.session.hasModule('fees'))
                        FilledButton.icon(
                          style: FilledButton.styleFrom(backgroundColor: const Color(0xFFECFDF5), foregroundColor: const Color(0xFF065F46)),
                          onPressed: () => context.go('/school-admin/fees'),
                          icon: const Icon(Icons.payments_outlined, size: 16),
                          label: const Text('Fee ledger'),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),

            // 2. Platform Announcements Alert Strip
            if (platformNotices.isNotEmpty) ...[
              PanelCard(
                title: 'Platform announcements (${platformNotices.length})',
                child: Column(
                  children: [
                    for (final b in platformNotices)
                      ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        leading: const Icon(Icons.campaign_outlined, size: 20, color: Color(0xFF0F766E)),
                        title: Text(b['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w700)),
                        subtitle: Text('${b['body'] ?? ''}\nFrom ${b['createdBy'] ?? 'Platform'} · ${Formatting.fmtDateTime(b['createdAt'] as String?)}'),
                        trailing: const StatusBadge(value: 'platform', labelOverride: 'Platform'),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
            ],

            // 3. School Quick Office Actions Strip
            PanelCard(
              title: 'Quick campus desk actions',
              child: LayoutBuilder(
                builder: (context, c) {
                  final cols = c.maxWidth >= 820 ? 4 : (c.maxWidth >= 460 ? 2 : 1);
                  const gap = 10.0;
                  final itemW = (c.maxWidth - gap * (cols - 1)) / cols;
                  return Wrap(
                    spacing: gap,
                    runSpacing: gap,
                    children: [
                      for (final s in shortcuts)
                        SizedBox(
                          width: itemW,
                          child: InkWell(
                            borderRadius: BorderRadius.circular(12),
                            onTap: () => context.go(s.route),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                              decoration: BoxDecoration(
                                color: KakshaColors.surfaceSoft,
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(color: KakshaColors.rule),
                              ),
                              child: Row(
                                children: [
                                  Container(
                                    width: 34,
                                    height: 34,
                                    decoration: BoxDecoration(
                                      color: s.tone.withValues(alpha: 0.12),
                                      borderRadius: BorderRadius.circular(9),
                                    ),
                                    child: Icon(s.icon, size: 18, color: s.tone),
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text(
                                      s.label,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5, color: KakshaColors.ink),
                                    ),
                                  ),
                                  const Icon(Icons.chevron_right_rounded, size: 18, color: KakshaColors.muted),
                                ],
                              ),
                            ),
                          ),
                        ),
                    ],
                  );
                },
              ),
            ),
            const SizedBox(height: 16),

            // 4. Campus Census Row
            FactGrid(
              items: [
                FactItem(
                  label: 'Enrolled students',
                  value: '${data['students'] ?? 0}',
                  note: 'View student directory',
                  onTap: () => context.go('/school-admin/students'),
                ),
                FactItem(
                  label: 'Active faculty',
                  value: '${data['teachers'] ?? 0}',
                  note: 'Teaching & class staff',
                  onTap: () => context.go('/school-admin/teachers'),
                ),
                FactItem(
                  label: 'Classes running',
                  value: '${data['classes'] ?? 0}',
                  note: 'Subjects & assignments',
                  onTap: () => context.go('/school-admin/classes'),
                ),
                FactItem(
                  label: 'Admissions waiting',
                  value: '${data['admissionsWaiting'] ?? 0}',
                  note: 'Review applicants',
                  onTap: () => context.go('/school-admin/admissions'),
                ),
              ],
            ),
            const SizedBox(height: 16),

            // 5. Daily School Operations: Subject Attendance Progress + Fee Health
            LayoutBuilder(
              builder: (context, constraints) {
                final twoCol = constraints.maxWidth >= 820;

                Widget? attPanel;
                if (att != null) {
                  final taken = (att['taken'] as num?)?.toInt() ?? 0;
                  final totalRegs = (att['classes'] as num?)?.toInt() ?? 0;
                  final progress = totalRegs > 0 ? (taken / totalRegs).clamp(0.0, 1.0) : 0.0;
                  attPanel = PanelCard(
                    title: 'Today’s class attendance',
                    actions: [
                      OutlinedButton(
                        onPressed: () => context.go('/school-admin/attendance'),
                        child: const Text('Open registers'),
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
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text('$taken of $totalRegs classes marked', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                              Text('${(progress * 100).round()}%', style: const TextStyle(fontWeight: FontWeight.w800, color: Color(0xFF0F766E))),
                            ],
                          ),
                          const SizedBox(height: 8),
                          ClipRRect(
                            borderRadius: BorderRadius.circular(999),
                            child: LinearProgressIndicator(
                              value: progress,
                              minHeight: 8,
                              backgroundColor: KakshaColors.ruleSoft,
                              color: const Color(0xFF0F766E),
                            ),
                          ),
                          const SizedBox(height: 14),
                          FactGrid(
                            inset: true,
                            items: [
                              FactItem(label: 'Present', value: '${att['present'] ?? 0}'),
                              FactItem(label: 'Absent', value: '${att['absent'] ?? 0}'),
                              FactItem(label: 'On leave', value: '${att['leave'] ?? 0}'),
                            ],
                          ),
                          if (attWaiting.isNotEmpty) ...[
                            const SizedBox(height: 12),
                            Text('Pending classes (${attWaiting.length})', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 8,
                              runSpacing: 6,
                              children: [
                                for (final c in attWaiting)
                                  ActionChip(
                                    label: Text('${c['label']} · ${c['classTeacher'] ?? 'Unassigned'}'),
                                    onPressed: () => context.go('/school-admin/attendance'),
                                  ),
                              ],
                            ),
                          ],
                        ],
                      ],
                    ),
                  );
                }

                Widget? feePanel;
                if (fees != null) {
                  final billed = (fees['billed'] as num?) ?? 0;
                  final collected = (fees['collected'] as num?) ?? 0;
                  final outstanding = (fees['outstanding'] as num?) ?? 0;
                  final overdue = (fees['overdue'] as num?)?.toInt() ?? 0;
                  final feeRatio = billed > 0 ? (collected / billed).clamp(0.0, 1.0).toDouble() : 0.0;
                  feePanel = PanelCard(
                    title: 'School fee collection',
                    actions: [
                      OutlinedButton(
                        onPressed: () => context.go('/school-admin/fees'),
                        child: const Text('Student fee ledger'),
                      ),
                    ],
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              'Collected ${Formatting.fmtMoney(collected)} of ${Formatting.fmtMoney(billed)}',
                              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                            ),
                            Text('${(feeRatio * 100).round()}%', style: const TextStyle(fontWeight: FontWeight.w800, color: Color(0xFFB45309))),
                          ],
                        ),
                        const SizedBox(height: 8),
                        ClipRRect(
                          borderRadius: BorderRadius.circular(999),
                          child: LinearProgressIndicator(
                            value: feeRatio,
                            minHeight: 8,
                            backgroundColor: KakshaColors.ruleSoft,
                            color: const Color(0xFF059669),
                          ),
                        ),
                        const SizedBox(height: 14),
                        FactGrid(
                          inset: true,
                          items: [
                            FactItem(label: 'Collected', value: Formatting.fmtMoney(collected)),
                            FactItem(label: 'Outstanding', value: Formatting.fmtMoney(outstanding)),
                            FactItem(label: 'Overdue invoices', value: '$overdue'),
                          ],
                        ),
                      ],
                    ),
                  );
                }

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

            // 6. Campus Calendar & Recent Notices
            LayoutBuilder(
              builder: (context, constraints) {
                final twoCol = constraints.maxWidth >= 820;
                final upcomingPanel = PanelCard(
                  title: 'Upcoming school calendar',
                  actions: [
                    OutlinedButton(
                      onPressed: () => context.go('/school-admin/calendar'),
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
                                trailing: StatusBadge(value: ev['type'] as String? ?? 'event'),
                              ),
                          ],
                        ),
                );

                final noticePanel = widget.session.hasModule('communication')
                    ? PanelCard(
                        title: 'Recent school notices',
                        actions: [
                          OutlinedButton(
                            onPressed: () => context.go('/school-admin/notices'),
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

            // 7. Recent School Activity Log
            PanelCard(
              title: 'Recent campus changes',
              actions: [
                OutlinedButton(
                  onPressed: () => context.go('/school-admin/audit'),
                  child: const Text('Full audit log'),
                ),
              ],
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: recent,
                empty: const EmptyState(title: 'No changes recorded yet'),
                cols: [
                  TableCol(head: 'When', cell: (r) => Text(Formatting.fmtDateTime(r['at'] as String?))),
                  TableCol(head: 'Action', lead: true, cell: (r) => Text(r['action'] as String? ?? '')),
                  TableCol(head: 'Details', cell: (r) => Text(r['detail'] as String? ?? '')),
                  TableCol(head: 'By', cell: (r) => Text('${r['actor'] ?? ''} (${r['actorRole'] ?? ''})')),
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}

class _OfficeShortcut {
  const _OfficeShortcut({required this.icon, required this.label, required this.route, required this.tone});
  final IconData icon;
  final String label;
  final String route;
  final Color tone;
}
