import 'dart:async';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/app_shell.dart';
import '../core/widgets.dart';
import '../shared/shared_features.dart';

class FamilyChildState extends ChangeNotifier {
  FamilyChildState(this.session);
  final SessionController session;

  List<Map<String, dynamic>> children = [];
  String? selectedId;
  bool loading = true;
  String? error;

  Map<String, dynamic>? get selectedChild {
    if (children.isEmpty) return null;
    for (final c in children) {
      if (c['id'] == selectedId) return c;
    }
    return children.first;
  }

  Future<void> load() async {
    loading = true;
    error = null;
    notifyListeners();
    try {
      final ref = Map<String, dynamic>.from(await session.call('reference') as Map);
      final list = ((ref['children'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      children = list;
      if (selectedId == null || !list.any((c) => c['id'] == selectedId)) {
        selectedId = list.isNotEmpty ? list.first['id'] as String : null;
      }
      loading = false;
      notifyListeners();
    } catch (e) {
      error = e.toString();
      loading = false;
      notifyListeners();
    }
  }

  void select(String id) {
    if (selectedId == id) return;
    selectedId = id;
    notifyListeners();
  }
}

class FamilyShell extends StatefulWidget {
  const FamilyShell({
    super.key,
    required this.session,
    required this.currentPath,
    required this.builder,
  });

  final SessionController session;
  final String currentPath;
  final Widget Function(BuildContext context, FamilyChildState childState) builder;

  @override
  State<FamilyShell> createState() => _FamilyShellState();
}

class _FamilyShellState extends State<FamilyShell> {
  late final FamilyChildState _childState = FamilyChildState(widget.session);

  @override
  void initState() {
    super.initState();
    _childState.load();
  }

  @override
  void dispose() {
    _childState.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _childState,
      builder: (context, _) {
        final kids = _childState.children;
        final cur = _childState.selectedChild;
        final topBar = kids.length > 1
            ? Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: PanelCard(
                  child: Wrap(
                    spacing: 10,
                    runSpacing: 8,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      const Text('Viewing child:', style: TextStyle(fontWeight: FontWeight.w600, color: KakshaColors.muted)),
                      for (final k in kids)
                        ChoiceChip(
                          label: Text('${k['name']} (${k['classLabel']})'),
                          selected: cur?['id'] == k['id'],
                          onSelected: (_) => _childState.select(k['id'] as String),
                        ),
                    ],
                  ),
                ),
              )
            : null;

        return AppShell(
          session: widget.session,
          portal: 'family',
          currentPath: widget.currentPath,
          topBar: topBar,
          child: _childState.loading
              ? const Center(child: Padding(padding: EdgeInsets.all(40), child: CircularProgressIndicator()))
              : _childState.error != null
                  ? CalloutBanner(
                      tone: BadgeTone.bad,
                      message: _childState.error!,
                      child: OutlinedButton(onPressed: _childState.load, child: const Text('Retry')),
                    )
                  : kids.isEmpty
                      ? const EmptyState(
                          title: 'No linked student record',
                          subtitle: 'Ask your school office to link your account to your student record.',
                        )
                      : widget.builder(context, _childState),
        );
      },
    );
  }
}

class FamilyOverviewScreen extends StatefulWidget {
  const FamilyOverviewScreen({super.key, required this.session, required this.child});
  final SessionController session;
  final Map<String, dynamic> child;

  @override
  State<FamilyOverviewScreen> createState() => _FamilyOverviewScreenState();
}

class _FamilyOverviewScreenState extends State<FamilyOverviewScreen> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _loading = true;
  int _lastPushSerial = 0;
  Timer? _liveTimer;

  @override
  void initState() {
    super.initState();
    _lastPushSerial = widget.session.pushSerial;
    widget.session.addListener(_onSessionChange);
    _liveTimer = Timer.periodic(const Duration(seconds: 20), (_) {
      if (mounted) _load(silent: true);
    });
    _load();
  }

  @override
  void dispose() {
    _liveTimer?.cancel();
    widget.session.removeListener(_onSessionChange);
    super.dispose();
  }

  void _onSessionChange() {
    if (widget.session.pushSerial != _lastPushSerial) {
      _lastPushSerial = widget.session.pushSerial;
      _load(silent: true);
    }
  }

  @override
  void didUpdateWidget(covariant FamilyOverviewScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.child['id'] != widget.child['id']) _load();
  }

  Future<void> _load({bool silent = false}) async {
    if (!silent) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final res = Map<String, dynamic>.from(await widget.session.call('familyOverview', [widget.child['id']]) as Map);
      if (mounted) {
        setState(() {
          _data = res;
          _loading = false;
          _error = null;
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

  @override
  Widget build(BuildContext context) {
    final d = _data;
    final st = (d?['student'] as Map<String, dynamic>?) ?? widget.child;
    final att = d?['attendance'] as Map<String, dynamic>?;
    final fees = d?['fees'] as Map<String, dynamic>?;
    final todaySlots = ((d?['today'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final homework = ((d?['homework'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final notices = ((d?['notices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final platformNotices = ((d?['platformNotices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final events = ((d?['events'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final result = d?['result'] as Map<String, dynamic>?;
    final currentUser = widget.session.me?.user;
    final school = widget.session.me?.school;
    final canSeeFees = widget.session.hasModule('fees') && (currentUser?.role == 'parent' || (school?.studentsCanSeeFees ?? false));
    final showEmailReminder = currentUser != null &&
        currentUser.role == 'student' &&
        currentUser.email.trim().isEmpty;

    final quickSections = [
      if (widget.session.hasModule('homework'))
        (icon: Icons.menu_book_outlined, label: 'Homework', route: '/family/homework', tone: const Color(0xFF1D4ED8)),
      if (canSeeFees)
        (icon: Icons.payments_outlined, label: 'Fees & Slips', route: '/family/fees', tone: const Color(0xFFB45309)),
      if (widget.session.hasModule('communication'))
        (icon: Icons.forum_outlined, label: 'Requests to school', route: '/family/requests', tone: const Color(0xFF0F766E)),
      if (widget.session.hasModule('attendance'))
        (icon: Icons.fact_check_outlined, label: 'Attendance', route: '/family/attendance', tone: const Color(0xFF047857)),
      if (widget.session.hasModule('timetable'))
        (icon: Icons.calendar_view_week_outlined, label: 'Timetable', route: '/family/timetable', tone: const Color(0xFF6D28D9)),
      if (widget.session.hasModule('communication'))
        (icon: Icons.campaign_outlined, label: 'Notices', route: '/family/notices', tone: const Color(0xFFBE185D)),
      if (widget.session.hasModule('exams'))
        (icon: Icons.grading_outlined, label: 'Exams & results', route: '/family/results', tone: const Color(0xFF4338CA)),
      (icon: Icons.event_outlined, label: 'Calendar', route: '/family/calendar', tone: const Color(0xFF0369A1)),
    ];

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: d,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (showEmailReminder) ...[
            PanelCard(
              title: 'Add your email for Forgot Password & email sign-in',
              actions: [
                FilledButton.icon(
                  onPressed: () => showUpdateEmailDialog(context, widget.session),
                  icon: const Icon(Icons.mark_email_read_outlined, size: 16),
                  label: const Text('Add email'),
                ),
              ],
              child: const CalloutBanner(
                tone: BadgeTone.warn,
                message: 'No email is added to your student account yet. Add your real email so you can receive Forgot Password reset links.',
              ),
            ),
            const SizedBox(height: 16),
          ],
          HeroBanner(
            eyebrow: widget.session.me?.school?.name ?? 'Student & Parent Portal',
            title: st['name'] as String? ?? 'Home',
            subtitle: '${st['classLabel'] ?? ''} · Roll ${st['rollNo'] ?? ''} · Class teacher: ${st['classTeacher'] ?? '—'}',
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
            ],
          ),
          FactGrid(
            items: [
              if (att != null)
                FactItem(
                  label: 'Attendance',
                  value: att['percent'] != null ? '${att['percent']}%' : '—',
                  note: att['today'] != null ? 'Today: ${att['today']}' : 'Today not marked yet',
                  onTap: () => context.go('/family/attendance'),
                ),
              if (fees != null)
                FactItem(
                  label: 'Fee balance',
                  value: Formatting.fmtMoney((fees['balance'] as num?) ?? 0),
                  note: (fees['overdue'] ?? 0) > 0 ? '${fees['overdue']} overdue' : (fees['nextDue'] != null ? 'Due ${Formatting.fmtDate(fees['nextDue'] as String?)}' : 'All clear'),
                  onTap: () => context.go('/family/fees'),
                ),
              if (result != null)
                FactItem(
                  label: 'Latest result',
                  value: result['percent'] != null ? '${result['percent']}% (${result['grade']})' : '—',
                  note: ((result['exam'] as Map<String, dynamic>?)?['name'] as String?) ?? '',
                  onTap: () => context.go('/family/results'),
                ),
              FactItem(
                label: 'Admission No',
                value: st['admissionNo'] as String? ?? '—',
                note: Formatting.fmtDate(Formatting.todayIso(), style: 'short'),
              ),
            ],
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Quick portal sections',
            child: LayoutBuilder(
              builder: (context, c) {
                final cols = c.maxWidth >= 820 ? 4 : (c.maxWidth >= 460 ? 2 : 1);
                const gap = 10.0;
                final itemW = (c.maxWidth - gap * (cols - 1)) / cols;
                return Wrap(
                  spacing: gap,
                  runSpacing: gap,
                  children: [
                    for (final s in quickSections)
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
                                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                                  ),
                                ),
                                const Icon(Icons.chevron_right, size: 18, color: KakshaColors.muted),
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
          if (d?['today'] != null) ...[
            const SizedBox(height: 16),
            PanelCard(
              title: 'Today’s periods',
              actions: [OutlinedButton(onPressed: () => context.go('/family/timetable'), child: const Text('Full timetable'))],
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: todaySlots,
                empty: EmptyState(title: d?['workingDay'] == true ? 'No classes scheduled today' : 'Non-working day'),
                cols: [
                  TableCol(head: 'Period', numeric: true, cell: (s) => Text('P${s['period']}')),
                  TableCol(
                    head: 'Time',
                    cell: (s) {
                      final t = s['time'] as Map<String, dynamic>?;
                      return Text(t != null ? '${t['start']} – ${t['end']}' : '—');
                    },
                  ),
                  TableCol(head: 'Subject', lead: true, cell: (s) => Text(s['subjectName'] as String? ?? '')),
                  TableCol(head: 'Teacher', cell: (s) => Text(s['teacherName'] as String? ?? '')),
                ],
              ),
            ),
          ],
          const SizedBox(height: 16),
          LayoutBuilder(
            builder: (context, constraints) {
              final twoCol = constraints.maxWidth >= 820;
              final hwCard = d?['homework'] == null
                  ? null
                  : PanelCard(
                      title: 'Upcoming homework',
                      actions: [OutlinedButton(onPressed: () => context.go('/family/homework'), child: const Text('All homework'))],
                      child: homework.isEmpty
                          ? const EmptyState(title: 'No pending homework')
                          : Column(
                              children: [
                                for (final h in homework)
                                  ListTile(
                                    dense: true,
                                    contentPadding: EdgeInsets.zero,
                                    title: Text(h['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
                                    subtitle: Text('${h['subjectName']} · Due ${Formatting.fmtDate(h['dueOn'] as String?)}'),
                                  ),
                              ],
                            ),
                    );
              final evCard = PanelCard(
                title: 'Upcoming events',
                actions: [OutlinedButton(onPressed: () => context.go('/family/calendar'), child: const Text('Calendar'))],
                child: events.isEmpty
                    ? const EmptyState(title: 'No upcoming events')
                    : Column(
                        children: [
                          for (final e in events)
                            ListTile(
                              dense: true,
                              contentPadding: EdgeInsets.zero,
                              title: Text(e['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
                              subtitle: Text(Formatting.fmtDate(e['date'] as String?)),
                              trailing: StatusBadge(value: e['type'] as String? ?? 'event'),
                            ),
                        ],
                      ),
              );
              if (twoCol && hwCard != null) {
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(child: hwCard),
                    const SizedBox(width: 16),
                    Expanded(child: evCard),
                  ],
                );
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (hwCard != null) ...[hwCard, const SizedBox(height: 16)],
                  evCard,
                ],
              );
            },
          ),
          if (platformNotices.isNotEmpty) ...[
            const SizedBox(height: 16),
            PanelCard(
              title: 'Platform announcements (${platformNotices.length})',
              actions: [OutlinedButton(onPressed: () => context.go('/family/notices'), child: const Text('All notices'))],
              child: Column(
                children: [
                  for (final b in platformNotices)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.campaign_outlined, size: 19, color: KakshaColors.blue),
                      title: Text(b['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text('${b['body'] ?? ''}\nFrom ${b['createdBy'] ?? 'Platform'} · ${Formatting.fmtDateTime(b['createdAt'] as String?)}'),
                      trailing: const StatusBadge(value: 'platform', labelOverride: 'Platform'),
                    ),
                ],
              ),
            ),
          ],
          if (notices.isNotEmpty) ...[
            const SizedBox(height: 16),
            PanelCard(
              title: 'Recent school notices',
              actions: [OutlinedButton(onPressed: () => context.go('/family/notices'), child: const Text('All notices'))],
              child: Column(
                children: [
                  for (final n in notices)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text(n['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
                      subtitle: Text('${n['body'] ?? ''}\nFrom ${n['createdBy'] ?? 'School'} · ${Formatting.fmtDateTime(n['createdAt'] as String?)}'),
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

class FamilyCalendarScreen extends StatefulWidget {
  const FamilyCalendarScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<FamilyCalendarScreen> createState() => _FamilyCalendarScreenState();
}

class _FamilyCalendarScreenState extends State<FamilyCalendarScreen> {
  List<Map<String, dynamic>> _events = [];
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
      final res = await widget.session.call('listEvents', ['student']);
      if (mounted) {
        setState(() {
          _events = (res as List<dynamic>).cast<Map<String, dynamic>>();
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
    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _events,
      onRetry: _load,
      builder: (rows) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const PageHeader(title: 'School calendar', subtitle: 'Holidays, exams, events and deadlines'),
          PanelCard(
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: rows,
              empty: const EmptyState(title: 'No upcoming events'),
              cols: [
                TableCol(head: 'Date', cell: (e) => Text(Formatting.fmtDate(e['date'] as String?))),
                TableCol(head: 'Event', lead: true, cell: (e) => Text(e['title'] as String? ?? '')),
                TableCol(head: 'Type', cell: (e) => StatusBadge(value: e['type'] as String? ?? 'event')),
                TableCol(head: 'Details', cell: (e) => Text((e['details'] as String?)?.isNotEmpty == true ? e['details'] as String : '—')),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class FamilyTimetableScreen extends StatefulWidget {
  const FamilyTimetableScreen({super.key, required this.session, required this.child});
  final SessionController session;
  final Map<String, dynamic> child;

  @override
  State<FamilyTimetableScreen> createState() => _FamilyTimetableScreenState();
}

class _FamilyTimetableScreenState extends State<FamilyTimetableScreen> {
  Map<String, dynamic>? _tt;
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant FamilyTimetableScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.child['classId'] != widget.child['classId']) _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = Map<String, dynamic>.from(await widget.session.call('timetable', [
        {'classId': widget.child['classId']}
      ]) as Map);
      if (mounted) {
        setState(() {
          _tt = res;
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
    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _tt,
      onRetry: _load,
      builder: (data) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(title: 'Timetable', subtitle: '${widget.child['name']} · ${widget.child['classLabel']}'),
          PanelCard(flush: true, child: TimetableGridView(data: data, showField: 'teacherName')),
        ],
      ),
    );
  }
}

class FamilyAttendanceScreen extends StatefulWidget {
  const FamilyAttendanceScreen({super.key, required this.session, required this.studentId});
  final SessionController session;
  final String studentId;

  @override
  State<FamilyAttendanceScreen> createState() => _FamilyAttendanceScreenState();
}

class _FamilyAttendanceScreenState extends State<FamilyAttendanceScreen> {
  Map<String, dynamic>? _data;
  String _subjectFilter = '';
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant FamilyAttendanceScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.studentId != widget.studentId) {
      _subjectFilter = '';
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = Map<String, dynamic>.from(await widget.session.call('studentAttendance', [widget.studentId]) as Map);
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

  @override
  Widget build(BuildContext context) {
    final totals = (_data?['totals'] as Map<String, dynamic>?) ?? {};
    final days = ((_data?['days'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final bySubject = ((_data?['bySubject'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final filteredDays = _subjectFilter.isEmpty ? days : days.where((d) => d['subjectId'] == _subjectFilter).toList();

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _data,
      onRetry: _load,
      builder: (data) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Attendance record',
            subtitle: 'Overall across subjects: ${data['percent'] != null ? '${data['percent']}%' : 'No sessions recorded yet'}',
          ),
          FactGrid(
            items: [
              FactItem(label: 'Present', value: '${totals['present'] ?? 0}'),
              FactItem(label: 'Late', value: '${totals['late'] ?? 0}'),
              FactItem(label: 'Absent', value: '${totals['absent'] ?? 0}'),
              FactItem(label: 'On leave', value: '${totals['leave'] ?? 0}'),
            ],
          ),
          if (bySubject.isNotEmpty) ...[
            const SizedBox(height: 16),
            PanelCard(
              title: 'Subject-wise summary',
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: bySubject,
                empty: const EmptyState(title: 'No subject records'),
                cols: [
                  TableCol(head: 'Subject', lead: true, cell: (s) => Text('${s['subjectName'] ?? ''}')),
                  TableCol(head: 'Present', numeric: true, cell: (s) => Text('${s['present'] ?? 0}')),
                  TableCol(head: 'Late', numeric: true, cell: (s) => Text('${s['late'] ?? 0}')),
                  TableCol(head: 'Absent', numeric: true, cell: (s) => Text('${s['absent'] ?? 0}')),
                  TableCol(head: 'Attendance %', numeric: true, cell: (s) => Text(s['percent'] != null ? '${s['percent']}%' : '—')),
                ],
              ),
            ),
          ],
          const SizedBox(height: 16),
          PanelCard(
            title: 'Date & subject history',
            actions: [
              if (bySubject.length > 1)
                CompactSelect(
                  width: 200,
                  value: _subjectFilter,
                  labelText: 'Subject',
                  items: [
                    const DropdownMenuItem(value: '', child: Text('All subjects')),
                    for (final s in bySubject)
                      DropdownMenuItem(value: s['subjectId'] as String, child: Text(s['subjectName'] as String)),
                  ],
                  onChanged: (v) => setState(() => _subjectFilter = v ?? ''),
                ),
            ],
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: filteredDays,
              empty: const EmptyState(title: 'No attendance marked yet'),
              cols: [
                TableCol(head: 'Date', lead: true, cell: (d) => Text(Formatting.fmtDate(d['date'] as String?, style: 'long'))),
                TableCol(head: 'Subject', cell: (d) => Text(d['subjectName'] as String? ?? 'General')),
                TableCol(head: 'Mark', cell: (d) => StatusBadge(value: d['mark'] as String? ?? '')),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class FamilyHomeworkScreen extends StatelessWidget {
  const FamilyHomeworkScreen({super.key, required this.session, required this.child});
  final SessionController session;
  final Map<String, dynamic> child;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(title: 'Homework', subtitle: '${child['name']} · ${child['classLabel']}'),
        HomeworkPanel(key: ValueKey(child['id']), session: session, studentId: child['id'] as String),
      ],
    );
  }
}

class FamilyResultsScreen extends StatefulWidget {
  const FamilyResultsScreen({super.key, required this.session, required this.studentId});
  final SessionController session;
  final String studentId;

  @override
  State<FamilyResultsScreen> createState() => _FamilyResultsScreenState();
}

class _FamilyResultsScreenState extends State<FamilyResultsScreen> {
  List<Map<String, dynamic>> _exams = [];
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant FamilyResultsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.studentId != widget.studentId) _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.session.call('listExams', [widget.studentId]);
      if (mounted) {
        setState(() {
          _exams = (res as List<dynamic>).cast<Map<String, dynamic>>();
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
    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _exams,
      onRetry: _load,
      builder: (rows) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const PageHeader(title: 'Exams & report cards', subtitle: 'View published report cards and upcoming exam schedules'),
          PanelCard(
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: rows,
              empty: const EmptyState(title: 'No exams scheduled yet'),
              cols: [
                TableCol(head: 'Exam', lead: true, cell: (e) => Text(e['name'] as String? ?? '')),
                TableCol(head: 'Dates', cell: (e) => Text('${Formatting.fmtDate(e['start'] as String?)} – ${Formatting.fmtDate(e['end'] as String?)}')),
                TableCol(head: 'Max marks', numeric: true, cell: (e) => Text('${e['maxMarks'] ?? 100}')),
                TableCol(head: 'Status', cell: (e) => StatusBadge(value: e['status'] as String? ?? '')),
                TableCol(
                  head: '',
                  cell: (e) => e['status'] == 'published'
                      ? FilledButton(
                          onPressed: () async {
                            try {
                              final card = Map<String, dynamic>.from(
                                await widget.session.call('reportCard', [e['id'], widget.studentId]) as Map,
                              );
                              if (context.mounted) await showReportCardDialog(context, card);
                            } catch (err) {
                              appToast.error(err.toString());
                            }
                          },
                          child: const Text('Report card'),
                        )
                      : const Text('Pending publish', style: TextStyle(color: KakshaColors.muted, fontSize: 12.5)),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class FamilyFeesScreen extends StatefulWidget {
  const FamilyFeesScreen({super.key, required this.session, required this.child});
  final SessionController session;
  final Map<String, dynamic> child;

  @override
  State<FamilyFeesScreen> createState() => _FamilyFeesScreenState();
}

class _FamilyFeesScreenState extends State<FamilyFeesScreen> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _loading = true;

  bool get _studentHidden =>
      widget.session.me?.user.role == 'student' && widget.session.me?.school?.studentsCanSeeFees != true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant FamilyFeesScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.child['id'] != widget.child['id']) _load();
  }

  Future<void> _load() async {
    if (_studentHidden) {
      setState(() {
        _loading = false;
        _error = null;
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = Map<String, dynamic>.from(await widget.session.call('studentInvoices', [widget.child['id']]) as Map);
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

  @override
  Widget build(BuildContext context) {
    if (_studentHidden) {
      return const Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(title: 'Fees & receipts'),
          CalloutBanner(
            tone: BadgeTone.info,
            message: 'Your school shares fee invoices and receipts with parents and guardians only.',
          ),
        ],
      );
    }

    final invoices = ((_data?['invoices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final schoolName = ((_data?['school'] as Map<String, dynamic>?)?['name'] as String?) ?? widget.session.me?.school?.name ?? '';
    final totalFee = invoices.fold<num>(0, (a, i) => a + ((i['amount'] as num?) ?? 0));
    final totalPaid = invoices.fold<num>(0, (a, i) => a + ((i['paid'] as num?) ?? 0));
    final totalBalance = invoices.fold<num>(0, (a, i) => a + ((i['balance'] as num?) ?? 0));
    final slips = <Map<String, dynamic>>[];
    for (final inv in invoices) {
      final payments = ((inv['payments'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      for (final p in payments) {
        slips.add({
          ...p,
          'invoiceNumber': inv['number'],
          'invoiceTitle': inv['title'],
        });
      }
    }
    slips.sort((a, b) => (b['paidOn'] as String? ?? '').compareTo(a['paidOn'] as String? ?? '') != 0
        ? (b['paidOn'] as String? ?? '').compareTo(a['paidOn'] as String? ?? '')
        : (b['receiptNo'] as String? ?? '').compareTo(a['receiptNo'] as String? ?? ''));

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _data,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Fees & payment slips',
            subtitle: '${widget.child['name']} · ${widget.child['classLabel']} · Read-only record updated by school office',
          ),
          FactGrid(
            items: [
              FactItem(label: 'Total fee', value: Formatting.fmtMoney(totalFee)),
              FactItem(label: 'Total paid', value: Formatting.fmtMoney(totalPaid)),
              FactItem(label: 'Balance due', value: Formatting.fmtMoney(totalBalance)),
              FactItem(label: 'Payment slips', value: '${slips.length}'),
            ],
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Fee invoices',
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: invoices,
              empty: const EmptyState(title: 'No fee invoices raised yet'),
              cols: [
                TableCol(head: 'Invoice', lead: true, cell: (i) => Text('${i['number']} · ${i['title']}')),
                TableCol(head: 'Due date', cell: (i) => Text(Formatting.fmtDate(i['dueOn'] as String?))),
                TableCol(head: 'Total fee', numeric: true, cell: (i) => Text(Formatting.fmtMoney((i['amount'] as num?) ?? 0))),
                TableCol(head: 'Paid', numeric: true, cell: (i) => Text(Formatting.fmtMoney((i['paid'] as num?) ?? 0))),
                TableCol(head: 'Balance', numeric: true, cell: (i) => Text(Formatting.fmtMoney((i['balance'] as num?) ?? 0))),
                TableCol(head: 'Status', cell: (i) => StatusBadge(value: i['status'] as String? ?? '')),
                TableCol(
                  head: '',
                  cell: (i) => OutlinedButton(
                    onPressed: () => showInvoiceDialog(
                      context,
                      inv: i,
                      student: {
                        'name': widget.child['name'] ?? '',
                        'classLabel': widget.child['classLabel'] ?? '',
                        'admissionNo': widget.child['admissionNo'] ?? '',
                      },
                      school: Map<String, dynamic>.from((_data?['school'] as Map?) ?? {'name': schoolName, 'address': ''}),
                    ),
                    child: const Text('Receipt / Slips'),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Date-wise payment & installment history (View-only)',
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: slips,
              empty: const EmptyState(title: 'No installment payments recorded yet'),
              cols: [
                TableCol(head: 'Payment date', lead: true, cell: (p) => Text(Formatting.fmtDate(p['paidOn'] as String?))),
                TableCol(head: 'Receipt / Slip no.', cell: (p) => Text(p['receiptNo'] as String? ?? '')),
                TableCol(head: 'Fee item', cell: (p) => Text('${p['invoiceNumber']} · ${p['invoiceTitle']}')),
                TableCol(head: 'Method', cell: (p) => Text(p['method'] as String? ?? '')),
                TableCol(head: 'Amount paid', numeric: true, cell: (p) => Text(Formatting.fmtMoney((p['amount'] as num?) ?? 0))),
                TableCol(head: 'Note', cell: (p) => Text(((p['note'] as String?) ?? '').isNotEmpty ? p['note'] as String : '—')),
                TableCol(head: 'Recorded by', cell: (p) => Text(p['recordedBy'] as String? ?? '')),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class FamilyNoticesScreen extends StatelessWidget {
  const FamilyNoticesScreen({super.key, required this.session, required this.child});
  final SessionController session;
  final Map<String, dynamic> child;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(title: 'Notices', subtitle: 'School and class announcements for ${child['name']}'),
        NoticesPanel(key: ValueKey(child['id']), session: session, studentId: child['id'] as String),
      ],
    );
  }
}

class FamilyRequestsScreen extends StatelessWidget {
  const FamilyRequestsScreen({super.key, required this.session, required this.children});
  final SessionController session;
  final List<Map<String, dynamic>> children;

  @override
  Widget build(BuildContext context) {
    final isStudent = session.me?.user.role == 'student';
    final opts = [
      for (final c in children) FieldOption(value: c['id'] as String, label: '${c['name']} (${c['classLabel']})'),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(
          title: 'Requests & messages',
          subtitle: isStudent
              ? 'Send leave notes, fee questions, document requests, or general enquiries to your school office or class teacher and track replies & status'
              : 'Send leave notes, fee questions, or transport requests to your child’s school',
        ),
        ThreadsPanel(
          session: session,
          students: opts,
          startLabel: 'New request or message',
          emptyHint: 'Need to notify the school office, ask about fees or documents, or request leave? Start a request here.',
        ),
      ],
    );
  }
}
