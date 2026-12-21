import 'dart:async';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';
import '../shared/shared_features.dart';

class FacultyTodayScreen extends StatefulWidget {
  const FacultyTodayScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<FacultyTodayScreen> createState() => _FacultyTodayScreenState();
}

class _FacultyTodayScreenState extends State<FacultyTodayScreen> {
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

  Future<void> _load({bool silent = false}) async {
    if (!silent) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final res = Map<String, dynamic>.from(await widget.session.call('teacherDashboard') as Map);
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
    final todaySlots = ((d?['today'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final attTodo = ((d?['attendanceToDo'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final marksTodo = ((d?['marksToEnter'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final homework = ((d?['homework'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final events = ((d?['events'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final notices = ((d?['notices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final platformNotices = ((d?['platformNotices'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final saved = ((d?['saved'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: d,
      onRetry: _load,
      builder: (data) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          HeroBanner(
            eyebrow: widget.session.me?.school?.name ?? 'Faculty Portal',
            title: 'Today · ${widget.session.me?.user.name ?? ''}',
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
              if (widget.session.hasModule('attendance'))
                FilledButton.icon(
                  style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: KakshaColors.ink),
                  onPressed: () => context.go('/teacher/attendance'),
                  icon: const Icon(Icons.fact_check_outlined, size: 16),
                  label: const Text('Take attendance'),
                ),
            ],
          ),
          if (data['workingDay'] != true) ...[
            const CalloutBanner(tone: BadgeTone.info, message: 'Today is marked as a non-working day / holiday on the school calendar.'),
            const SizedBox(height: 16),
          ],
          if (attTodo.isNotEmpty) ...[
            PanelCard(
              title: 'Subject attendance pending today (${attTodo.length})',
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final item in attTodo)
                    FilledButton.tonalIcon(
                      onPressed: () => context.go('/teacher/attendance?classId=${item['classId']}&subjectId=${item['subjectId']}'),
                      icon: const Icon(Icons.checklist_rtl, size: 16),
                      label: Text('${item['classLabel']} · ${item['subjectName']}'),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 16),
          ],
          if (marksTodo.isNotEmpty) ...[
            PanelCard(
              title: 'Marks entry open (${marksTodo.length})',
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: marksTodo,
                empty: const SizedBox.shrink(),
                cols: [
                  TableCol(head: 'Exam', lead: true, cell: (m) => Text(m['examName'] as String? ?? '')),
                  TableCol(head: 'Class', cell: (m) => Text(m['classLabel'] as String? ?? '')),
                  TableCol(head: 'Subject', cell: (m) => Text(m['subjectName'] as String? ?? '')),
                  TableCol(head: 'Missing', numeric: true, cell: (m) => Text('${m['missing']} / ${m['total']}')),
                  TableCol(
                    head: '',
                    cell: (m) => FilledButton(
                      onPressed: () => context.go('/teacher/marks/${m['examId']}/class/${m['classId']}/subject/${m['subjectId']}'),
                      child: const Text('Enter marks'),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),
          ],
          if (data['today'] != null) ...[
            PanelCard(
              title: 'My periods today',
              actions: [OutlinedButton(onPressed: () => context.go('/teacher/timetable'), child: const Text('Full timetable'))],
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: todaySlots,
                empty: const EmptyState(title: 'No scheduled periods today'),
                cols: [
                  TableCol(head: 'Period', numeric: true, cell: (s) => Text('P${s['period']}')),
                  TableCol(
                    head: 'Time',
                    cell: (s) {
                      final t = s['time'] as Map<String, dynamic>?;
                      return Text(t != null ? '${t['start']} – ${t['end']}' : '—');
                    },
                  ),
                  TableCol(head: 'Class', lead: true, cell: (s) => Text(s['classLabel'] as String? ?? '')),
                  TableCol(head: 'Subject', cell: (s) => Text(s['subjectName'] as String? ?? '')),
                  if (widget.session.hasModule('attendance'))
                    TableCol(
                      head: '',
                      cell: (s) => OutlinedButton(
                        onPressed: () => context.go('/teacher/attendance?classId=${s['classId']}&subjectId=${s['subjectId']}'),
                        child: const Text('Attendance'),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 16),
          ],
          LayoutBuilder(
            builder: (context, constraints) {
              final twoCol = constraints.maxWidth >= 820;
              final hwCard = data['homework'] == null
                  ? null
                  : PanelCard(
                      title: 'Active homework',
                      actions: [OutlinedButton(onPressed: () => context.go('/teacher/homework'), child: const Text('All homework'))],
                      child: homework.isEmpty
                          ? const EmptyState(title: 'No upcoming homework due')
                          : Column(
                              children: [
                                for (final h in homework)
                                  ListTile(
                                    dense: true,
                                    contentPadding: EdgeInsets.zero,
                                    title: Text(h['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
                                    subtitle: Text('${h['classLabel']} · ${h['subjectName']} · Due ${Formatting.fmtDate(h['dueOn'] as String?)}'),
                                  ),
                              ],
                            ),
                    );
              final evCard = PanelCard(
                title: 'Teacher calendar ahead',
                actions: [OutlinedButton(onPressed: () => context.go('/teacher/calendar'), child: const Text('Calendar'))],
                child: events.isEmpty
                    ? const EmptyState(title: 'Nothing upcoming')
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
              actions: [OutlinedButton(onPressed: () => context.go('/teacher/notices'), child: const Text('All notices'))],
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
              actions: [OutlinedButton(onPressed: () => context.go('/teacher/notices'), child: const Text('All notices'))],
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
          if (saved.isNotEmpty) ...[
            const SizedBox(height: 16),
            PanelCard(
              title: 'Your recent updates',
              child: Column(
                children: [
                  for (final item in saved)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.check_circle_outline, color: KakshaColors.ok, size: 18),
                      title: Text(item['text'] as String? ?? ''),
                      trailing: Text(Formatting.fmtDateTime(item['at'] as String?), style: const TextStyle(fontSize: 12, color: KakshaColors.muted)),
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

class FacultyClassesScreen extends StatefulWidget {
  const FacultyClassesScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<FacultyClassesScreen> createState() => _FacultyClassesScreenState();
}

class _FacultyClassesScreenState extends State<FacultyClassesScreen> {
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
      final ref = Map<String, dynamic>.from(await widget.session.call('reference') as Map);
      if (mounted) {
        setState(() {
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

  @override
  Widget build(BuildContext context) {
    final myTid = widget.session.me?.user.teacherId;
    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _classes,
      onRetry: _load,
      builder: (rows) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(title: 'My classes', subtitle: '${rows.length} assigned classes'),
          PanelCard(
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: rows,
              empty: const EmptyState(title: 'No classes assigned yet'),
              cols: [
                TableCol(
                  head: 'Class',
                  lead: true,
                  cell: (c) => InkWell(
                    onTap: () => context.go('/teacher/classes/${c['id']}'),
                    child: Text(c['label'] as String? ?? '', style: const TextStyle(color: KakshaColors.blue, fontWeight: FontWeight.w600)),
                  ),
                ),
                TableCol(head: 'Room', cell: (c) => Text((c['room'] as String?)?.isNotEmpty == true ? c['room'] as String : '—')),
                TableCol(
                  head: 'Role',
                  cell: (c) => c['classTeacherId'] == myTid
                      ? const StatusBadge(value: 'active', labelOverride: 'Class teacher')
                      : const Text('Subject teacher'),
                ),
                TableCol(head: 'Students', numeric: true, cell: (c) => Text('${c['students'] ?? 0}')),
                TableCol(
                  head: '',
                  cell: (c) => TextButton(onPressed: () => context.go('/teacher/classes/${c['id']}'), child: const Text('Open roster')),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class FacultyClassDetailScreen extends StatefulWidget {
  const FacultyClassDetailScreen({super.key, required this.session, required this.classId});
  final SessionController session;
  final String classId;

  @override
  State<FacultyClassDetailScreen> createState() => _FacultyClassDetailScreenState();
}

class _FacultyClassDetailScreenState extends State<FacultyClassDetailScreen> {
  Map<String, dynamic>? _roster;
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
      final res = Map<String, dynamic>.from(await widget.session.call('classRoster', [widget.classId]) as Map);
      if (mounted) {
        setState(() {
          _roster = res;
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
    final r = _roster;
    final subjects = ((r?['subjects'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final students = ((r?['students'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: r,
      onRetry: _load,
      builder: (data) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: data['label'] as String? ?? 'Class',
            subtitle: 'Room ${(data['room'] as String?)?.isNotEmpty == true ? data['room'] : '—'} · Class teacher: ${data['classTeacher'] ?? '—'}',
            backLabel: 'Classes',
            onBack: () => context.go('/teacher/classes'),
            actions: [
              if (widget.session.hasModule('attendance'))
                FilledButton(
                  onPressed: () => context.go('/teacher/attendance?classId=${widget.classId}'),
                  child: const Text('Take attendance'),
                ),
            ],
          ),
          PanelCard(
            title: 'Subjects taught',
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final s in subjects) Chip(label: Text('${s['name']} · ${s['teacher']}')),
              ],
            ),
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Students (${students.length})',
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: students,
              empty: const EmptyState(title: 'No enrolled students'),
              cols: [
                TableCol(head: 'Roll', numeric: true, cell: (s) => Text('${s['rollNo'] ?? ''}')),
                TableCol(head: 'Student', lead: true, cell: (s) => Text(s['name'] as String? ?? '')),
                TableCol(head: 'Admission No', cell: (s) => Text(s['admissionNo'] as String? ?? '')),
                TableCol(head: 'Guardian', cell: (s) => Text('${s['guardian'] ?? '—'} · ${s['guardianPhone'] ?? ''}')),
                TableCol(head: 'Attendance %', numeric: true, cell: (s) => Text(s['attendance'] != null ? '${s['attendance']}%' : '—')),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class FacultyAttendanceScreen extends StatefulWidget {
  const FacultyAttendanceScreen({super.key, required this.session, this.initialClassId, this.initialSubjectId});
  final SessionController session;
  final String? initialClassId;
  final String? initialSubjectId;

  @override
  State<FacultyAttendanceScreen> createState() => _FacultyAttendanceScreenState();
}

class _FacultyAttendanceScreenState extends State<FacultyAttendanceScreen> {
  List<Map<String, dynamic>> _classes = [];
  List<Map<String, dynamic>> _classSubjects = [];
  String? _classId;
  String? _subjectId;
  String _date = Formatting.todayIso();
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  List<Map<String, dynamic>> _subjectsFor(String? classId) {
    if (classId == null) return const [];
    final entry = _classSubjects.where((x) => x['classId'] == classId).firstOrNull;
    return ((entry?['subjects'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
  }

  bool _isClassTeacherFor(String? classId) {
    if (classId == null) return false;
    final entry = _classSubjects.where((x) => x['classId'] == classId).firstOrNull;
    return entry?['isClassTeacher'] == true;
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final ref = Map<String, dynamic>.from(await widget.session.call('reference') as Map);
      final classes = ((ref['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      final classSubjects = ((ref['myAttendanceSubjects'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      final initClass = widget.initialClassId;
      final selectedClass = (initClass != null && classes.any((c) => c['id'] == initClass))
          ? initClass
          : (_classId != null && classes.any((c) => c['id'] == _classId))
              ? _classId
              : (classes.isNotEmpty ? classes.first['id'] as String : null);
      final subsEntry = selectedClass == null ? null : classSubjects.where((x) => x['classId'] == selectedClass).firstOrNull;
      final subs = ((subsEntry?['subjects'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      final initSub = widget.initialSubjectId;
      final selectedSub = (initSub != null && subs.any((s) => s['id'] == initSub))
          ? initSub
          : (_subjectId != null && subs.any((s) => s['id'] == _subjectId))
              ? _subjectId
              : (subs.isNotEmpty ? subs.first['id'] as String : null);
      if (mounted) {
        setState(() {
          _classes = classes;
          _classSubjects = classSubjects;
          _classId = selectedClass;
          _subjectId = selectedSub;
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

  void _selectClass(String? classId) {
    final subs = _subjectsFor(classId);
    setState(() {
      _classId = classId;
      _subjectId = subs.isNotEmpty ? subs.first['id'] as String : null;
    });
  }

  Future<void> _pickDate() async {
    final init = Formatting.parseIso(_date) ?? DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: init,
      firstDate: DateTime(2020),
      lastDate: DateTime.now(),
    );
    if (picked != null) setState(() => _date = Formatting.toIso(picked));
  }

  @override
  Widget build(BuildContext context) {
    final subjects = _subjectsFor(_classId);
    final isClassTeacher = _isClassTeacherFor(_classId);
    final activeSubject = subjects.where((s) => s['id'] == _subjectId).firstOrNull;

    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _classes,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Take subject attendance',
            subtitle: 'Select class → subject → mark student attendance (${Formatting.fmtDate(_date, style: 'long')})',
            actions: [
              OutlinedButton.icon(
                onPressed: _pickDate,
                icon: const Icon(Icons.calendar_today_outlined, size: 16),
                label: Text(_date == Formatting.todayIso() ? 'Today ($_date)' : _date),
              ),
              OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh, size: 16), label: const Text('Refresh')),
            ],
          ),
          if (_classes.isEmpty)
            const PanelCard(
              child: EmptyState(
                title: 'No classes assigned to you yet',
                subtitle: 'Once your School Admin schedules you in the Timetable or sets you as Class Teacher, your classes and subjects will appear here.',
              ),
            )
          else ...[
            PanelCard(
              title: isClassTeacher ? 'Choose class & subject (Class Teacher — all subjects enabled)' : 'Choose class & your assigned subject',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 12,
                    runSpacing: 12,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      CompactSelect(
                        width: 210,
                        value: _classId,
                        labelText: '1. Class',
                        items: [for (final c in _classes) DropdownMenuItem(value: c['id'] as String, child: Text(c['label'] as String))],
                        onChanged: _selectClass,
                      ),
                      if (subjects.isNotEmpty)
                        CompactSelect(
                          width: 240,
                          fieldKey: ValueKey('sub_${_classId}_$_subjectId'),
                          value: _subjectId,
                          labelText: '2. Subject',
                          items: [
                            for (final s in subjects)
                              DropdownMenuItem(value: s['id'] as String, child: Text('${s['name']} (${s['code']})')),
                          ],
                          onChanged: (v) => setState(() => _subjectId = v),
                        ),
                    ],
                  ),
                  if (subjects.length > 1) ...[
                    const SizedBox(height: 12),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        for (final s in subjects)
                          ChoiceChip(
                            label: Text('${s['name']} (${s['code']})'),
                            selected: s['id'] == _subjectId,
                            onSelected: (_) => setState(() => _subjectId = s['id'] as String),
                          ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 16),
            if (_classId == null || _subjectId == null)
              const PanelCard(
                child: EmptyState(
                  title: 'No subjects assigned for attendance in this class',
                  subtitle: 'Ask your School Admin to assign your faculty to a subject in Timetable or Classes & Subjects.',
                ),
              )
            else
              AttendanceRegisterPanel(
                key: ValueKey('${_classId}_${_subjectId}_$_date'),
                session: widget.session,
                classId: _classId!,
                subjectId: _subjectId!,
                subjectLabel: activeSubject?['name'] as String?,
                date: _date,
              ),
          ],
        ],
      ),
    );
  }
}

class FacultyMarksScreen extends StatefulWidget {
  const FacultyMarksScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<FacultyMarksScreen> createState() => _FacultyMarksScreenState();
}

class _FacultyMarksScreenState extends State<FacultyMarksScreen> {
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
      final res = await widget.session.call('listExams');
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
          PageHeader(title: 'Exams & marks', subtitle: '${rows.length} exams for your classes'),
          PanelCard(flush: true, child: ExamTableWidget(rows: rows, basePath: '/teacher/marks')),
        ],
      ),
    );
  }
}

class FacultyHomeworkScreen extends StatelessWidget {
  const FacultyHomeworkScreen({super.key, required this.session});
  final SessionController session;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const PageHeader(title: 'Homework', subtitle: 'Set homework for your classes and subjects (families are notified via FCM)'),
        HomeworkPanel(session: session, manage: true),
      ],
    );
  }
}

class FacultyTimetableScreen extends StatefulWidget {
  const FacultyTimetableScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<FacultyTimetableScreen> createState() => _FacultyTimetableScreenState();
}

class _FacultyTimetableScreenState extends State<FacultyTimetableScreen> {
  Map<String, dynamic>? _ref;
  String _mode = 'mine'; // 'mine' or classId
  Map<String, dynamic>? _tt;
  String? _error;
  bool _loading = true;

  bool get _canEdit => widget.session.me?.school?.calendarEditors['teacher'] == widget.session.me?.user.teacherId;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load([String? mode]) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final ref = _ref ?? Map<String, dynamic>.from(await widget.session.call('reference') as Map);
      final targetMode = mode ?? _mode;
      final q = targetMode == 'mine' ? {'mine': true} : {'classId': targetMode};
      final tt = Map<String, dynamic>.from(await widget.session.call('timetable', [q]) as Map);
      if (mounted) {
        setState(() {
          _ref = ref;
          _mode = targetMode;
          _tt = tt;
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

  Future<void> _editSlot(int day, int period, Map<String, dynamic>? current) async {
    if (!_canEdit || _mode == 'mine' || _ref == null) return;
    final subjects = ((_ref!['subjects'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final teachers = ((_ref!['teachers'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();

    await showFormDialog(
      context,
      title: '${Formatting.dayNames[day]} · Period $period',
      initial: {
        'subjectId': current?['subjectId'] ?? '',
        'teacherId': current?['teacherId'] ?? (teachers.isNotEmpty ? teachers.first['id'] : ''),
      },
      fields: [
        FormFieldSpec(
          name: 'subjectId',
          label: 'Subject',
          type: FieldType.select,
          options: [
            const FieldOption(value: '', label: 'Free period (clear slot)'),
            for (final s in subjects) FieldOption(value: s['id'] as String, label: '${s['name']} (${s['code']})'),
          ],
        ),
        FormFieldSpec(
          name: 'teacherId',
          label: 'Teacher',
          type: FieldType.select,
          showIf: (v) => (v['subjectId'] ?? '').toString().isNotEmpty,
          options: [
            const FieldOption(value: '', label: 'Select teacher'),
            for (final t in teachers) FieldOption(value: t['id'] as String, label: t['name'] as String),
          ],
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('setTimetableSlot', [
          {'classId': _mode, 'day': day, 'period': period, 'subjectId': v['subjectId'] ?? '', 'teacherId': v['teacherId'] ?? ''}
        ]);
        appToast.success('Timetable updated');
        await _load(_mode);
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final classes = ((_ref?['timetableClasses'] as List<dynamic>?) ?? (_ref?['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _tt,
      onRetry: () => _load(),
      builder: (data) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Timetable',
            subtitle: _mode == 'mine'
                ? 'Your weekly teaching schedule'
                : _canEdit
                    ? 'Click any cell to edit class timetable'
                    : 'Class weekly timetable',
            actions: [
              CompactSelect(
                width: 240,
                value: _mode,
                items: [
                  const DropdownMenuItem(value: 'mine', child: Text('My teaching schedule')),
                  for (final c in classes) DropdownMenuItem(value: c['id'] as String, child: Text('Class ${c['label']}')),
                ],
                onChanged: (v) {
                  if (v != null) _load(v);
                },
              ),
            ],
          ),
          PanelCard(
            flush: true,
            child: TimetableGridView(
              data: data,
              showField: _mode == 'mine' ? 'classLabel' : 'teacherName',
              onCellTap: (_canEdit && _mode != 'mine') ? _editSlot : null,
            ),
          ),
        ],
      ),
    );
  }
}

class FacultyNoticesScreen extends StatelessWidget {
  const FacultyNoticesScreen({super.key, required this.session});
  final SessionController session;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const PageHeader(title: 'Notices', subtitle: 'Announcements for staff and your assigned classes'),
        NoticesPanel(session: session),
      ],
    );
  }
}

class FacultyMessagesScreen extends StatefulWidget {
  const FacultyMessagesScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<FacultyMessagesScreen> createState() => _FacultyMessagesScreenState();
}

class _FacultyMessagesScreenState extends State<FacultyMessagesScreen> {
  List<FieldOption> _students = [];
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
          const PageHeader(title: 'Parent messages', subtitle: 'Conversations with parents for your classes'),
          ThreadsPanel(
            session: widget.session,
            students: students,
            startLabel: 'Message parent',
            emptyHint: 'Messages with parents in your classes appear here.',
          ),
        ],
      ),
    );
  }
}
