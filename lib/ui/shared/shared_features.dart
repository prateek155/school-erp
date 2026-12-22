import 'dart:async';
import 'dart:convert';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/csv_util.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';

// ── Attendance Register (shared by Admin & Faculty) ───────────────────────────

class AttendanceRegisterPanel extends StatefulWidget {
  const AttendanceRegisterPanel({
    super.key,
    required this.session,
    required this.classId,
    required this.subjectId,
    required this.date,
    this.subjectLabel,
    this.onSaved,
  });

  final SessionController session;
  final String classId;
  final String subjectId;
  final String date;
  final String? subjectLabel;
  final VoidCallback? onSaved;

  @override
  State<AttendanceRegisterPanel> createState() => _AttendanceRegisterPanelState();
}

class _AttendanceRegisterPanelState extends State<AttendanceRegisterPanel> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  Object? _error;
  final Map<String, String> _entries = {};
  bool _dirty = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant AttendanceRegisterPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.classId != widget.classId || oldWidget.subjectId != widget.subjectId || oldWidget.date != widget.date) {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.session.call('attendanceRegister', [widget.classId, widget.date, widget.subjectId]) as Map<String, dynamic>;
      if (!mounted) return;
      final rec = res['record'] as Map<String, dynamic>?;
      final rawEntries = (rec?['entries'] as Map<String, dynamic>?) ?? {};
      setState(() {
        _data = res;
        _entries
          ..clear()
          ..addAll(rawEntries.map((k, v) => MapEntry(k, v.toString())));
        _dirty = false;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      final c = await widget.session.call('saveAttendance', [widget.classId, widget.date, _entries, widget.subjectId]) as Map<String, dynamic>;
      appToast.success('Attendance saved: ${(c['present'] as num) + (c['late'] as num)} present, ${c['absent']} absent');
      await _load();
      widget.onSaved?.call();
    } catch (e) {
      appToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _data,
      onRetry: _load,
      builder: (d) {
        final students = (d['students'] as List<dynamic>).cast<Map<String, dynamic>>();
        final future = widget.date.compareTo(Formatting.todayIso()) > 0;
        final workingDay = d['workingDay'] == true;
        final holiday = d['holiday'] as String?;
        final record = d['record'] as Map<String, dynamic>?;
        final marked = students.where((s) => _entries.containsKey(s['id'])).length;
        final subjectTitle = (d['subjectName'] as String?) ?? widget.subjectLabel ?? 'Subject';
        final faculty = ((d['assignedFaculty'] as List<dynamic>?) ?? []).join(', ');

        return PanelCard(
          flush: true,
          title: '${d['classLabel']} · $subjectTitle (${Formatting.fmtDate(widget.date, style: 'short')})',
          actions: [
            if (d['isClassTeacher'] == true && widget.session.me?.user.role == 'teacher')
              const StatusBadge(value: 'active', labelOverride: 'Class teacher access'),
            if (!future && students.isNotEmpty)
              OutlinedButton(
                onPressed: () => setState(() {
                  for (final s in students) {
                    _entries[s['id'] as String] = _entries[s['id'] as String] ?? 'present';
                  }
                  _dirty = true;
                }),
                child: const Text('Mark rest present'),
              ),
          ],
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (faculty.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                  child: Text('Assigned faculty: $faculty', style: const TextStyle(fontSize: 12.5, color: KakshaColors.muted)),
                ),
              if (!workingDay || holiday != null)
                Padding(
                  padding: const EdgeInsets.all(12),
                  child: CalloutBanner(
                    tone: BadgeTone.warn,
                    message: holiday != null
                        ? 'School calendar shows “$holiday” on this date. Record attendance only if classes were held.'
                        : 'This is not a working day in school settings.',
                  ),
                ),
              if (future)
                const EmptyState(title: 'This date is in the future', subtitle: 'Attendance can be recorded on the day or afterwards.')
              else if (students.isEmpty)
                EmptyState(title: 'No students in ${d['classLabel']} yet')
              else ...[
                for (final s in students)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: KakshaColors.ruleSoft))),
                    child: Wrap(
                      spacing: 12,
                      runSpacing: 8,
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            SizedBox(width: 32, child: Text('${s['rollNo']}', style: const TextStyle(color: KakshaColors.muted))),
                            Text(s['name'] as String, style: const TextStyle(fontWeight: FontWeight.w700)),
                          ],
                        ),
                        SegmentedButton<String>(
                          showSelectedIcon: false,
                          emptySelectionAllowed: true,
                          segments: const [
                            ButtonSegment(value: 'present', label: Text('Present')),
                            ButtonSegment(value: 'absent', label: Text('Absent')),
                            ButtonSegment(value: 'late', label: Text('Late')),
                            ButtonSegment(value: 'leave', label: Text('Leave')),
                          ],
                          selected: _entries[s['id']] != null ? {_entries[s['id']]!} : <String>{},
                          onSelectionChanged: (sel) {
                            if (sel.isEmpty) return;
                            setState(() {
                              _entries[s['id'] as String] = sel.first;
                              _dirty = true;
                            });
                          },
                        ),
                      ],
                    ),
                  ),
                Container(
                  color: const Color(0xFFFAFBFD),
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                  child: Wrap(
                    spacing: 12,
                    runSpacing: 8,
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        marked < students.length
                            ? '${students.length - marked} of ${students.length} still to mark.'
                            : _dirty
                                ? 'All ${students.length} marked · Unsaved changes'
                                : record != null
                                    ? 'Saved ${Formatting.fmtDateTime(record['updatedAt'] as String?)} by ${record['takenBy']}.'
                                    : 'Not taken yet.',
                        style: const TextStyle(fontSize: 13),
                      ),
                      FilledButton(
                        onPressed: _saving || !_dirty ? null : _save,
                        child: Text(_saving ? 'Saving…' : record != null ? 'Save changes' : 'Save attendance'),
                      ),
                    ],
                  ),
                ),
              ],
            ],
          ),
        );
      },
    );
  }
}

// ── Timetable Grid (shared across Admin, Faculty, Family) ───────────────────

class TimetableGridView extends StatelessWidget {
  const TimetableGridView({
    super.key,
    required this.data,
    required this.showField,
    this.onCellTap,
  });

  final Map<String, dynamic> data;
  final String showField; // 'teacherName' or 'classLabel'
  final void Function(int day, int period, Map<String, dynamic>? slot)? onCellTap;

  @override
  Widget build(BuildContext context) {
    final periods = (data['periods'] as List<dynamic>).cast<Map<String, dynamic>>();
    final days = (data['workingDays'] as List<dynamic>).map((e) => (e as num).toInt()).toList();
    final slots = (data['slots'] as List<dynamic>).cast<Map<String, dynamic>>();
    final todayWd = Formatting.weekday(Formatting.todayIso());

    if (slots.isEmpty && onCellTap == null) {
      return const EmptyState(title: 'No timetable yet', subtitle: 'The school has not entered lessons for this timetable.');
    }

    Map<String, dynamic>? at(int day, int period) {
      for (final s in slots) {
        if ((s['day'] as num).toInt() == day && (s['period'] as num).toInt() == period) return s;
      }
      return null;
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth < 680 && onCellTap == null) {
          return Column(
            children: [
              for (final d in days)
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      color: d == todayWd ? KakshaColors.mark : const Color(0xFFF7F8FA),
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                      child: Text(
                        d == todayWd ? '${Formatting.dayNames[d]}, today' : Formatting.dayNames[d],
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ),
                    for (final p in periods)
                      Builder(builder: (_) {
                        final s = at(d, (p['n'] as num).toInt());
                        return ListTile(
                          dense: true,
                          leading: Text('${p['start']}–${p['end']}', style: const TextStyle(fontSize: 12.5, color: KakshaColors.ink2)),
                          title: Text(s != null ? '${s['subjectName']} · ${s[showField]}' : 'Free',
                              style: TextStyle(fontWeight: s != null ? FontWeight.w600 : FontWeight.w400, color: s != null ? KakshaColors.ink : KakshaColors.muted)),
                        );
                      }),
                  ],
                ),
            ],
          );
        }

        return SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: ConstrainedBox(
            constraints: BoxConstraints(minWidth: constraints.maxWidth.clamp(700, 1400)),
            child: Table(
              border: TableBorder.all(color: KakshaColors.rule),
              defaultVerticalAlignment: TableCellVerticalAlignment.middle,
              columnWidths: const {0: FixedColumnWidth(116)},
              children: [
                TableRow(
                  decoration: const BoxDecoration(color: Color(0xFFF7F8FA)),
                  children: [
                    const Padding(padding: EdgeInsets.all(8), child: Text('Period', style: TextStyle(fontWeight: FontWeight.w700))),
                    for (final d in days)
                      Container(
                        color: d == todayWd ? KakshaColors.mark : null,
                        padding: const EdgeInsets.all(8),
                        child: Text(Formatting.dayNames[d], style: const TextStyle(fontWeight: FontWeight.w700)),
                      ),
                  ],
                ),
                for (final p in periods)
                  TableRow(
                    children: [
                      Container(
                        color: const Color(0xFFF7F8FA),
                        padding: const EdgeInsets.all(8),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Period ${p['n']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                            Text('${p['start']}–${p['end']}', style: const TextStyle(color: KakshaColors.muted, fontSize: 11.5)),
                          ],
                        ),
                      ),
                      for (final d in days)
                        Builder(builder: (_) {
                          final pn = (p['n'] as num).toInt();
                          final s = at(d, pn);
                          final inner = Container(
                            color: d == todayWd ? const Color(0xFFFFFBE6) : null,
                            padding: const EdgeInsets.all(8),
                            constraints: const BoxConstraints(minHeight: 54),
                            child: s != null
                                ? Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(s['subjectName'] as String, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                                      Text(s[showField] as String? ?? '—', style: const TextStyle(color: KakshaColors.muted, fontSize: 12)),
                                    ],
                                  )
                                : Text(onCellTap != null ? 'Add lesson' : 'Free', style: const TextStyle(color: KakshaColors.muted, fontSize: 12)),
                          );
                          return onCellTap == null
                              ? inner
                              : InkWell(onTap: () => onCellTap!(d, pn, s), child: inner);
                        }),
                    ],
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}

// ── Exams, Marks & Report Card ──────────────────────────────────────────────

class ExamTableWidget extends StatelessWidget {
  const ExamTableWidget({super.key, required this.rows, required this.basePath});
  final List<Map<String, dynamic>> rows;
  final String basePath;

  @override
  Widget build(BuildContext context) {
    return ResponsiveTable<Map<String, dynamic>>(
      rows: rows,
      empty: const EmptyState(title: 'No exams yet', subtitle: 'Exams appear here once the school office schedules them.'),
      cols: [
        TableCol(
          head: 'Exam',
          lead: true,
          cell: (r) => InkWell(
            onTap: () => context.go('$basePath/${r['id']}'),
            child: Text(r['name'] as String, style: const TextStyle(color: KakshaColors.blue, fontWeight: FontWeight.w700, decoration: TextDecoration.underline)),
          ),
        ),
        TableCol(head: 'Dates', cell: (r) => Text('${Formatting.fmtDate(r['start'] as String?, style: 'short')} to ${Formatting.fmtDate(r['end'] as String?)}')),
        TableCol(head: 'Classes', cell: (r) => Text(((r['classLabels'] as List<dynamic>?) ?? []).join(', '))),
        TableCol(head: 'Max marks', numeric: true, cell: (r) => Text('${r['maxMarks']}')),
        TableCol(head: 'Status', cell: (r) => StatusBadge(value: r['status'] as String)),
      ],
    );
  }
}

class ExamDetailScreen extends StatefulWidget {
  const ExamDetailScreen({
    super.key,
    required this.session,
    required this.examId,
    required this.basePath,
    required this.backLabel,
    this.actionsBuilder,
  });

  final SessionController session;
  final String examId;
  final String basePath;
  final String backLabel;
  final List<Widget> Function(Map<String, dynamic> detail, VoidCallback reload)? actionsBuilder;

  @override
  State<ExamDetailScreen> createState() => _ExamDetailScreenState();
}

class _ExamDetailScreenState extends State<ExamDetailScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  Object? _error;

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
      final res = await widget.session.call('examDetail', [widget.examId]) as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _data = res;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _data,
      onRetry: _load,
      builder: (d) {
        final exam = d['exam'] as Map<String, dynamic>;
        final classes = (d['classes'] as List<dynamic>).cast<Map<String, dynamic>>();
        final status = exam['status'] as String;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            PageHeader(
              backLabel: widget.backLabel,
              onBack: () => context.go(widget.basePath),
              title: '${exam['name']} (${status.replaceAll('_', ' ')})',
              subtitle: '${Formatting.fmtDate(exam['start'] as String?)} to ${Formatting.fmtDate(exam['end'] as String?)}. Max marks per subject: ${exam['maxMarks']}.',
              actions: widget.actionsBuilder?.call(d, _load) ?? [],
            ),
            if (status == 'scheduled')
              const Padding(
                padding: EdgeInsets.only(bottom: 14),
                child: CalloutBanner(message: 'Marks entry opens when a school administrator starts it.'),
              ),
            for (final c in classes) ...[
              PanelCard(
                flush: true,
                title: '${c['label']} (${c['strength']} students)',
                actions: [
                  if (status != 'scheduled')
                    OutlinedButton(
                      onPressed: () => context.go('${widget.basePath}/${exam['id']}/results/${c['classId']}'),
                      child: const Text('View class results'),
                    ),
                ],
                child: ResponsiveTable<Map<String, dynamic>>(
                  rows: (c['subjects'] as List<dynamic>).cast<Map<String, dynamic>>(),
                  empty: const EmptyState(title: 'No subjects assigned'),
                  cols: [
                    TableCol(head: 'Subject', lead: true, cell: (s) => Text(s['name'] as String)),
                    TableCol(head: 'Teacher', cell: (s) => Text(s['teacher'] as String)),
                    TableCol(
                      head: 'Marks entered',
                      cell: (s) => status == 'scheduled'
                          ? const Text('Not open', style: TextStyle(color: KakshaColors.muted))
                          : StatusBadge(
                              value: s['entered'] == c['strength'] ? 'ok' : 'warn',
                              toneOverride: s['entered'] == c['strength'] ? BadgeTone.ok : BadgeTone.warn,
                              labelOverride: s['entered'] == c['strength'] ? 'All ${c['strength']}' : '${s['entered']} of ${c['strength']}',
                            ),
                    ),
                    TableCol(
                      head: 'Actions',
                      cell: (s) => status != 'scheduled' && s['canEnter'] == true
                          ? OutlinedButton(
                              onPressed: () => context.go('${widget.basePath}/${exam['id']}/class/${c['classId']}/subject/${s['id']}'),
                              child: Text(status == 'published' ? 'View marks' : 'Enter marks'),
                            )
                          : const SizedBox.shrink(),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
            ],
            if (classes.isEmpty) const EmptyState(title: 'None of your classes sit this exam'),
          ],
        );
      },
    );
  }
}

class MarksSheetScreen extends StatefulWidget {
  const MarksSheetScreen({
    super.key,
    required this.session,
    required this.examId,
    required this.classId,
    required this.subjectId,
    required this.basePath,
  });

  final SessionController session;
  final String examId;
  final String classId;
  final String subjectId;
  final String basePath;

  @override
  State<MarksSheetScreen> createState() => _MarksSheetScreenState();
}

class _MarksSheetScreenState extends State<MarksSheetScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  Object? _error;
  final Map<String, TextEditingController> _ctrls = {};
  bool _dirty = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _ctrls.values) {
      c.dispose();
    }
    _ctrls.clear();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.session.call('marksSheet', [widget.examId, widget.classId, widget.subjectId]) as Map<String, dynamic>;
      if (!mounted) return;
      for (final c in _ctrls.values) {
        c.dispose();
      }
      _ctrls.clear();
      final students = (res['students'] as List<dynamic>).cast<Map<String, dynamic>>();
      for (final s in students) {
        _ctrls[s['id'] as String] = TextEditingController(text: s['score'] == null ? '' : '${s['score']}');
      }
      setState(() {
        _data = res;
        _dirty = false;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  Future<void> _save(num maxMarks) async {
    final scores = <String, num?>{};
    for (final entry in _ctrls.entries) {
      final raw = entry.value.text.trim();
      if (raw.isEmpty) {
        scores[entry.key] = null;
      } else {
        final v = num.tryParse(raw);
        if (v == null || v < 0 || v > maxMarks) {
          appToast.error('Enter marks between 0 and $maxMarks.');
          return;
        }
        scores[entry.key] = v;
      }
    }
    setState(() => _saving = true);
    try {
      final r = await widget.session.call('saveMarks', [widget.examId, widget.classId, widget.subjectId, scores]) as Map<String, dynamic>;
      appToast.success('Marks saved: ${r['saved']} of ${r['total']} students');
      await _load();
    } catch (e) {
      appToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _data,
      onRetry: _load,
      builder: (d) {
        final exam = d['exam'] as Map<String, dynamic>;
        final students = (d['students'] as List<dynamic>).cast<Map<String, dynamic>>();
        final maxMarks = exam['maxMarks'] as num;
        final status = exam['status'] as String;
        final isAdmin = widget.session.me?.user.role == 'admin';
        final locked = status == 'scheduled' || (status == 'published' && !isAdmin);

        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            PageHeader(
              backLabel: exam['name'] as String,
              onBack: () => context.go('${widget.basePath}/${widget.examId}'),
              title: '${d['subjectName']} marks, ${d['classLabel']}',
              subtitle: '${exam['name']}. Marks out of $maxMarks.',
            ),
            if (locked)
              Padding(
                padding: const EdgeInsets.only(bottom: 14),
                child: CalloutBanner(
                  message: status == 'published'
                      ? 'Results are published, so only a school administrator can correct marks.'
                      : 'Marks entry is not open yet.',
                ),
              ),
            PanelCard(
              flush: true,
              child: Column(
                children: [
                  for (final s in students)
                    ListTile(
                      leading: Text('${s['rollNo']}', style: const TextStyle(color: KakshaColors.muted)),
                      title: Text(s['name'] as String, style: const TextStyle(fontWeight: FontWeight.w700)),
                      trailing: SizedBox(
                        width: 110,
                        child: TextField(
                          controller: _ctrls[s['id']],
                          enabled: !locked,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          textAlign: TextAlign.right,
                          decoration: InputDecoration(hintText: '/ $maxMarks'),
                          onChanged: (_) => setState(() => _dirty = true),
                        ),
                      ),
                    ),
                  if (!locked)
                    Container(
                      color: const Color(0xFFFAFBFD),
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(_dirty ? 'Unsaved changes' : 'All changes saved', style: const TextStyle(fontSize: 13)),
                          FilledButton(
                            onPressed: _saving || !_dirty ? null : () => _save(maxMarks),
                            child: Text(_saving ? 'Saving…' : 'Save marks'),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}

class ClassResultsScreen extends StatefulWidget {
  const ClassResultsScreen({
    super.key,
    required this.session,
    required this.examId,
    required this.classId,
    required this.basePath,
  });

  final SessionController session;
  final String examId;
  final String classId;
  final String basePath;

  @override
  State<ClassResultsScreen> createState() => _ClassResultsScreenState();
}

class _ClassResultsScreenState extends State<ClassResultsScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  Object? _error;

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
      final res = await widget.session.call('examResults', [widget.examId, widget.classId]) as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _data = res;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _data,
      onRetry: _load,
      builder: (d) {
        final exam = d['exam'] as Map<String, dynamic>;
        final subjects = (d['subjects'] as List<dynamic>).map((e) => e.toString()).toList();
        final rows = (d['rows'] as List<dynamic>).cast<Map<String, dynamic>>();
        final sharedSchool = (d['school'] as Map<String, dynamic>?) ?? const <String, dynamic>{};
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            PageHeader(
              backLabel: exam['name'] as String,
              onBack: () => context.go('${widget.basePath}/${widget.examId}'),
              title: '${d['classLabel']} results',
              subtitle: '${exam['name']}. ${exam['status'] == 'published' ? 'Published to students and parents.' : 'Draft: only staff can see these.'}',
            ),
            PanelCard(
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: rows,
                empty: const EmptyState(title: 'No students in this class'),
                cols: [
                  TableCol(head: 'Roll', numeric: true, cell: (r) => Text('${(r['student'] as Map<String, dynamic>)['rollNo']}')),
                  TableCol(head: 'Student', lead: true, cell: (r) => Text((r['student'] as Map<String, dynamic>)['name'] as String)),
                  for (var idx = 0; idx < subjects.length; idx++)
                    TableCol(
                      head: subjects[idx],
                      numeric: true,
                      cell: (r) {
                        final subRows = (r['rows'] as List<dynamic>).cast<Map<String, dynamic>>();
                        final score = idx < subRows.length ? subRows[idx]['score'] : null;
                        return Text(score == null ? '–' : '$score');
                      },
                    ),
                  TableCol(head: 'Total', numeric: true, cell: (r) => Text('${r['total']}/${r['max']}')),
                  TableCol(head: '%', numeric: true, cell: (r) => Text('${r['percent'] ?? '–'}')),
                  TableCol(head: 'Grade', cell: (r) => Text('${r['grade']}')),
                  TableCol(
                    head: 'Actions',
                    cell: (r) => OutlinedButton(
                      onPressed: () => showReportCardDialog(context, {
                        ...r,
                        'school': {
                          ...(r['school'] as Map<String, dynamic>? ?? const <String, dynamic>{}),
                          ...sharedSchool,
                        },
                      }),
                      child: const Text('Report card'),
                    ),
                  ),
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}

Future<void> showReportCardDialog(BuildContext context, Map<String, dynamic> card) {
  final school = card['school'] as Map<String, dynamic>;
  final exam = card['exam'] as Map<String, dynamic>;
  final student = card['student'] as Map<String, dynamic>;
  final rows = (card['rows'] as List<dynamic>).cast<Map<String, dynamic>>();
  return showDialog<void>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text('Report card: ${student['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
      content: SizedBox(
        width: 580,
        child: SingleChildScrollView(
          child: Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(border: Border.all(color: KakshaColors.ink)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SchoolLogo(logo: school['logo'] as String?, size: 52),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(school['name'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                          if ((school['address'] as String? ?? '').isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(top: 2),
                              child: Text(school['address'] as String? ?? '', style: const TextStyle(fontSize: 12, color: KakshaColors.muted)),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 12),
                    Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                      const Text('Report card', style: TextStyle(fontWeight: FontWeight.w700)),
                      Text(exam['name'] as String? ?? ''),
                    ]),
                  ],
                ),
                const Divider(height: 20, color: KakshaColors.ink),
                Text('${student['name']}, ${student['classLabel']}, roll no. ${student['rollNo']}. Admission no. ${student['admissionNo']}.'),
                const SizedBox(height: 12),
                Table(
                  border: TableBorder.all(color: KakshaColors.rule),
                  children: [
                    const TableRow(
                      decoration: BoxDecoration(color: Color(0xFFF7F8FA)),
                      children: [
                        Padding(padding: EdgeInsets.all(6), child: Text('Subject', style: TextStyle(fontWeight: FontWeight.w700))),
                        Padding(padding: EdgeInsets.all(6), child: Text('Marks', textAlign: TextAlign.right, style: TextStyle(fontWeight: FontWeight.w700))),
                        Padding(padding: EdgeInsets.all(6), child: Text('Out of', textAlign: TextAlign.right, style: TextStyle(fontWeight: FontWeight.w700))),
                        Padding(padding: EdgeInsets.all(6), child: Text('Grade', style: TextStyle(fontWeight: FontWeight.w700))),
                      ],
                    ),
                    for (final r in rows)
                      TableRow(children: [
                        Padding(padding: const EdgeInsets.all(6), child: Text(r['subject'] as String)),
                        Padding(padding: const EdgeInsets.all(6), child: Text('${r['score'] ?? 'Not entered'}', textAlign: TextAlign.right)),
                        Padding(padding: const EdgeInsets.all(6), child: Text('${exam['maxMarks']}', textAlign: TextAlign.right)),
                        Padding(padding: const EdgeInsets.all(6), child: Text('${r['grade']}')),
                      ]),
                    TableRow(
                      decoration: const BoxDecoration(color: Color(0xFFF7F8FA)),
                      children: [
                        const Padding(padding: EdgeInsets.all(6), child: Text('Total', style: TextStyle(fontWeight: FontWeight.w700))),
                        Padding(padding: const EdgeInsets.all(6), child: Text('${card['total']}', textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w700))),
                        Padding(padding: const EdgeInsets.all(6), child: Text('${card['max']}', textAlign: TextAlign.right)),
                        Padding(padding: const EdgeInsets.all(6), child: Text('${card['grade']}', style: const TextStyle(fontWeight: FontWeight.w700))),
                      ],
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Text(
                  'Overall: ${card['percent'] ?? '–'}%, Grade ${card['grade']}.${card['passed'] != null ? ' Result: ${card['passed'] == true ? 'Passed' : 'Needs improvement'}.' : ''}',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              ],
            ),
          ),
        ),
      ),
      actions: [
        FilledButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
      ],
    ),
  );
}

// ── Notices, Homework, Threads, Invoices, Password Resets, Bulk Import ──────

const _audiences = {'everyone': 'Everyone', 'staff': 'Staff only', 'families': 'Students and parents'};

class NoticesPanel extends StatefulWidget {
  const NoticesPanel({super.key, required this.session, this.studentId, this.manage = false});
  final SessionController session;
  final String? studentId;
  final bool manage;

  @override
  State<NoticesPanel> createState() => _NoticesPanelState();
}

class _NoticesPanelState extends State<NoticesPanel> {
  List<Map<String, dynamic>>? _rows;
  List<Map<String, dynamic>> _platformRows = const [];
  List<FieldOption> _classes = const [];
  bool _loading = true;
  Object? _error;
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
      final futures = <Future<dynamic>>[
        widget.session.call('listAnnouncements', [if (widget.studentId != null) widget.studentId]),
        widget.session.call('listPlatformNotices'),
      ];
      if (widget.manage && _classes.isEmpty) {
        futures.add(widget.session.call('reference'));
      }
      final results = await Future.wait(futures);
      if (futures.length > 2) {
        final ref = results[2] as Map<String, dynamic>;
        _classes = ((ref['classes'] as List<dynamic>?) ?? [])
            .map((c) => FieldOption(value: c['id'] as String, label: c['label'] as String))
            .toList();
      }
      if (!mounted) return;
      setState(() {
        _rows = (results[0] as List<dynamic>).cast<Map<String, dynamic>>();
        _platformRows = (results[1] as List<dynamic>).cast<Map<String, dynamic>>();
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      if (!silent) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  Future<void> _openNoticeForm([Map<String, dynamic>? existing]) async {
    await showFormDialog(
      context,
      title: existing == null ? 'Publish notice' : 'Edit notice',
      submitLabel: existing == null ? 'Publish & notify' : 'Save changes',
      initial: {
        'title': existing?['title'] ?? '',
        'body': existing?['body'] ?? '',
        'audience': existing?['audience'] ?? 'everyone',
        'classId': existing?['classId'] ?? '',
        'expiresOn': existing?['expiresOn'] ?? '',
      },
      fields: [
        const FormFieldSpec(name: 'title', label: 'Title', requiredField: true, maxLength: 140),
        const FormFieldSpec(name: 'body', label: 'Notice text', type: FieldType.textarea, requiredField: true, maxLength: 2000),
        FormFieldSpec(
          name: 'audience',
          label: 'Who should see it',
          type: FieldType.select,
          requiredField: true,
          options: _audiences.entries.map((e) => FieldOption(value: e.key, label: e.value)).toList(),
        ),
        FormFieldSpec(
          name: 'classId',
          label: 'Limit to one class',
          type: FieldType.select,
          options: _classes,
          hint: 'Leave empty for the whole school.',
        ),
        FormFieldSpec(
          name: 'expiresOn',
          label: 'Expires on',
          type: FieldType.date,
          hint: 'Leave empty if notice should remain visible.',
          validator: (v, _) {
            final s = (v ?? '').toString().trim();
            if (s.isNotEmpty && s.compareTo(Formatting.todayIso()) < 0) return 'Expiry date cannot be in the past.';
            return null;
          },
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('saveAnnouncement', [v, if (existing != null) existing['id']]);
        appToast.success(existing == null ? 'Notice published & FCM alerts dispatched' : 'Notice updated');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final today = Formatting.todayIso();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_platformRows.isNotEmpty) ...[
          PanelCard(
            flush: true,
            title: 'Platform announcements (${_platformRows.length})',
            actions: [
              OutlinedButton.icon(
                onPressed: () => _load(),
                icon: const Icon(Icons.refresh, size: 16),
                label: const Text('Refresh'),
              ),
            ],
            child: Column(
              children: [
                for (final b in _platformRows)
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: KakshaColors.ruleSoft))),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(child: Text(b['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))),
                            const StatusBadge(value: 'platform', labelOverride: 'Platform'),
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '${Formatting.fmtDateTime(b['createdAt'] as String?)}, from ${b['createdBy'] ?? 'Platform Owner'}',
                          style: const TextStyle(color: KakshaColors.muted, fontSize: 12.5),
                        ),
                        const SizedBox(height: 6),
                        Text(b['body'] as String? ?? ''),
                      ],
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 16),
        ],
        PanelCard(
          flush: true,
          title: widget.manage ? 'Published notices' : 'School notices',
          actions: [
            if (_platformRows.isEmpty)
              OutlinedButton.icon(
                onPressed: () => _load(),
                icon: const Icon(Icons.refresh, size: 16),
                label: const Text('Refresh'),
              ),
            if (widget.manage)
              FilledButton.icon(
                onPressed: () => _openNoticeForm(),
                icon: const Icon(Icons.campaign_outlined, size: 16),
                label: const Text('Publish notice'),
              ),
          ],
          child: AsyncPanel<List<Map<String, dynamic>>>(
            loading: _loading,
            error: _error,
            data: _rows,
            onRetry: _load,
            builder: (rows) => rows.isEmpty
                ? EmptyState(title: 'No notices yet', subtitle: widget.manage ? 'Publish a notice to alert staff or families.' : 'School notices appear here.')
                : Column(
                    children: [
                      for (final n in rows)
                        Container(
                          padding: const EdgeInsets.all(16),
                          decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: KakshaColors.ruleSoft))),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Wrap(
                                      spacing: 8,
                                      crossAxisAlignment: WrapCrossAlignment.center,
                                      children: [
                                        Text(n['title'] as String, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                                        if ((n['expiresOn'] as String?)?.isNotEmpty == true)
                                          (n['expiresOn'] as String).compareTo(today) < 0
                                              ? const StatusBadge(value: 'cancelled', labelOverride: 'Expired')
                                              : StatusBadge(value: 'info', labelOverride: 'Expires ${Formatting.fmtDate(n['expiresOn'] as String)}'),
                                      ],
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      '${Formatting.fmtDateTime(n['createdAt'] as String?)}, from ${n['createdBy']}'
                                      '${widget.manage ? ' · For ${_audiences[n['audience']] ?? n['audience']}${(n['classLabel'] as String?)?.isNotEmpty == true ? ', ${n['classLabel']}' : ''}' : ''}',
                                      style: const TextStyle(color: KakshaColors.muted, fontSize: 12.5),
                                    ),
                                    const SizedBox(height: 6),
                                    Text(n['body'] as String),
                                  ],
                                ),
                              ),
                              if (widget.manage)
                                Wrap(
                                  spacing: 8,
                                  children: [
                                    OutlinedButton(
                                      onPressed: () => _openNoticeForm(n),
                                      child: const Text('Edit'),
                                    ),
                                    OutlinedButton(
                                      style: OutlinedButton.styleFrom(foregroundColor: KakshaColors.bad),
                                      onPressed: () => showConfirmDialog(
                                        context,
                                        title: 'Remove this notice?',
                                        message: '“${n['title']}” will no longer be shown to anyone.',
                                        confirmLabel: 'Remove notice',
                                        danger: true,
                                        onConfirm: () async {
                                          await widget.session.call('deleteAnnouncement', [n['id']]);
                                          appToast.success('Notice removed');
                                          await _load();
                                        },
                                      ),
                                      child: const Text('Remove'),
                                    ),
                                  ],
                                ),
                            ],
                          ),
                        ),
                    ],
                  ),
          ),
        ),
      ],
    );
  }
}

class HomeworkPanel extends StatefulWidget {
  const HomeworkPanel({super.key, required this.session, this.studentId, this.manage = false});
  final SessionController session;
  final String? studentId;
  final bool manage;

  @override
  State<HomeworkPanel> createState() => _HomeworkPanelState();
}

class _HomeworkPanelState extends State<HomeworkPanel> {
  List<Map<String, dynamic>>? _rows;
  Map<String, dynamic> _ref = const {};
  bool _loading = true;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant HomeworkPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.studentId != widget.studentId) _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.session.call('listHomework', [if (widget.studentId != null) widget.studentId]) as List<dynamic>;
      if (widget.manage) {
        _ref = await widget.session.call('reference') as Map<String, dynamic>;
      }
      if (!mounted) return;
      setState(() {
        _rows = res.cast<Map<String, dynamic>>();
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  Future<void> _openForm([Map<String, dynamic>? existing]) async {
    final isAdmin = widget.session.me?.user.role == 'admin';
    final classes = ((_ref['classes'] as List<dynamic>?) ?? [])
        .map((c) => FieldOption(value: c['id'] as String, label: c['label'] as String))
        .toList();
    final allSubjects = ((_ref['subjects'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final teaching = ((_ref['teaching'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final myTeacherId = _ref['myTeacherId'] as String?;
    final extraIds = widget.session.me?.user.extraClassIds ?? const [];

    List<FieldOption> subjectsFor(String classId) {
      return allSubjects
          .where((s) =>
              isAdmin ||
              extraIds.contains(classId) ||
              teaching.any((t) => t['classId'] == classId && t['subjectId'] == s['id'] && t['teacherId'] == myTeacherId))
          .map((s) => FieldOption(value: s['id'] as String, label: s['name'] as String))
          .toList();
    }

    await showFormDialog(
      context,
      title: existing == null ? 'Set homework' : 'Edit homework',
      submitLabel: existing == null ? 'Set homework' : 'Save changes',
      initial: existing == null
          ? {'classId': '', 'subjectId': '', 'title': '', 'details': '', 'dueOn': Formatting.addDays(Formatting.todayIso(), 1)}
          : Map<String, dynamic>.from(existing),
      fields: [
        FormFieldSpec(name: 'classId', label: 'Class', type: FieldType.select, requiredField: true, options: classes),
        FormFieldSpec(
          name: 'subjectId',
          label: 'Subject',
          type: FieldType.select,
          requiredField: true,
          optionsBuilder: (v) => subjectsFor((v['classId'] ?? '').toString()),
        ),
        const FormFieldSpec(name: 'title', label: 'Title', requiredField: true),
        const FormFieldSpec(name: 'details', label: 'Instructions', type: FieldType.textarea),
        const FormFieldSpec(name: 'dueOn', label: 'Due date', type: FieldType.date, requiredField: true),
      ],
      onSubmit: (v) async {
        await widget.session.call('saveHomework', [v, if (existing != null) existing['id']]);
        appToast.success(existing == null ? 'Homework assigned' : 'Homework updated');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return PanelCard(
      flush: true,
      title: widget.manage ? 'Homework set' : null,
      actions: [
        if (widget.manage)
          FilledButton.icon(
            onPressed: () => _openForm(),
            icon: const Icon(Icons.add, size: 16),
            label: const Text('Set homework'),
          ),
      ],
      child: AsyncPanel<List<Map<String, dynamic>>>(
        loading: _loading,
        error: _error,
        data: _rows,
        onRetry: _load,
        builder: (rows) => rows.isEmpty
            ? const EmptyState(title: 'No homework set')
            : Column(
                children: [
                  for (final h in rows)
                    ListTile(
                      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                      title: Text(h['title'] as String, style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('${h['subjectName']}${widget.studentId == null ? ', ${h['classLabel']}' : ''} · Due ${Formatting.fmtRelative(h['dueOn'] as String)} · Set by ${h['createdBy']}'),
                          if ((h['details'] as String?)?.isNotEmpty == true)
                            Padding(padding: const EdgeInsets.only(top: 4), child: Text(h['details'] as String)),
                        ],
                      ),
                      trailing: widget.manage && h['canEdit'] == true
                          ? Wrap(
                              spacing: 8,
                              children: [
                                OutlinedButton(onPressed: () => _openForm(h), child: const Text('Edit')),
                                OutlinedButton(
                                  style: OutlinedButton.styleFrom(foregroundColor: KakshaColors.bad),
                                  onPressed: () => showConfirmDialog(
                                    context,
                                    title: 'Remove homework?',
                                    message: '“${h['title']}” will be removed for ${h['classLabel']}.',
                                    confirmLabel: 'Remove',
                                    danger: true,
                                    onConfirm: () async {
                                      await widget.session.call('deleteHomework', [h['id']]);
                                      appToast.success('Homework removed');
                                      await _load();
                                    },
                                  ),
                                  child: const Text('Remove'),
                                ),
                              ],
                            )
                          : null,
                    ),
                ],
              ),
      ),
    );
  }
}

class ThreadsPanel extends StatefulWidget {
  const ThreadsPanel({
    super.key,
    required this.session,
    required this.students,
    required this.startLabel,
    required this.emptyHint,
  });

  final SessionController session;
  final List<FieldOption> students;
  final String startLabel;
  final String emptyHint;

  @override
  State<ThreadsPanel> createState() => _ThreadsPanelState();
}

class _ThreadsPanelState extends State<ThreadsPanel> {
  List<Map<String, dynamic>>? _rows;
  bool _loading = true;
  Object? _error;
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
      final res = await widget.session.call('listThreads') as List<dynamic>;
      if (!mounted) return;
      setState(() {
        _rows = res.cast<Map<String, dynamic>>();
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      if (!silent) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  Future<void> _openThread(Map<String, dynamic> initial) async {
    var current = initial;
    final replyCtrl = TextEditingController();
    final isStaff = widget.session.me?.user.role == 'admin' || widget.session.me?.user.role == 'teacher';
    await showDialog<void>(
      context: context,
      builder: (ctx) {
        var busy = false;
        return StatefulBuilder(
          builder: (ctx, setState) {
            final msgs = (current['messages'] as List<dynamic>).cast<Map<String, dynamic>>();
            final myId = widget.session.me?.user.id;
            return AlertDialog(
              title: Text(current['subject'] as String, style: const TextStyle(fontWeight: FontWeight.w700)),
              content: SizedBox(
                width: 560,
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Row(
                        children: [
                          Expanded(child: Text('${current['category']} · ${current['studentName']} (${current['classLabel']})', style: const TextStyle(color: KakshaColors.muted, fontSize: 13))),
                          StatusBadge(value: current['status'] as String),
                        ],
                      ),
                      const SizedBox(height: 12),
                      for (final m in msgs)
                        Container(
                          margin: const EdgeInsets.only(bottom: 8),
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: m['userId'] == myId ? KakshaColors.infoBg : const Color(0xFFFAFBFD),
                            borderRadius: BorderRadius.circular(4),
                            border: Border.all(color: m['userId'] == myId ? const Color(0xFFC9D9F0) : KakshaColors.ruleSoft),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text('${m['userId'] == myId ? 'You' : '${m['by']} (${m['byRole'] ?? ''})'}, ${Formatting.fmtDateTime(m['at'] as String?)}',
                                  style: const TextStyle(color: KakshaColors.muted, fontSize: 12)),
                              const SizedBox(height: 2),
                              Text(m['body'] as String),
                            ],
                          ),
                        ),
                      const SizedBox(height: 8),
                      TextField(
                        controller: replyCtrl,
                        maxLines: 3,
                        decoration: const InputDecoration(labelText: 'Reply'),
                      ),
                    ],
                  ),
                ),
              ),
              actions: [
                if (isStaff || current['status'] == 'closed')
                  OutlinedButton(
                    onPressed: busy
                        ? null
                        : () async {
                            setState(() => busy = true);
                            try {
                              final nextStatus = current['status'] == 'open' ? 'closed' : 'open';
                              final updated = await widget.session.call('setThreadStatus', [current['id'], nextStatus]) as Map<String, dynamic>;
                              appToast.success(nextStatus == 'closed' ? 'Request marked closed' : 'Request reopened');
                              setState(() {
                                current = updated;
                                busy = false;
                              });
                              await _load();
                            } catch (e) {
                              appToast.error(e.toString());
                              setState(() => busy = false);
                            }
                          },
                    child: Text(current['status'] == 'open' ? 'Mark closed' : 'Reopen'),
                  ),
                OutlinedButton(
                  onPressed: busy ? null : () => Navigator.of(ctx).pop(),
                  child: const Text('Close'),
                ),
                FilledButton(
                  onPressed: busy
                      ? null
                      : () async {
                          if (replyCtrl.text.trim().isEmpty) {
                            appToast.warning('Enter a reply first.');
                            return;
                          }
                          setState(() => busy = true);
                          try {
                            final updated = await widget.session.call('replyThread', [current['id'], replyCtrl.text.trim()]) as Map<String, dynamic>;
                            replyCtrl.clear();
                            appToast.success('Reply sent');
                            setState(() {
                              current = updated;
                              busy = false;
                            });
                            await _load();
                          } catch (e) {
                            appToast.error(e.toString());
                            setState(() => busy = false);
                          }
                        },
                  child: const Text('Send reply'),
                ),
              ],
            );
          },
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final role = widget.session.me?.user.role;
    final isFamily = role == 'parent' || role == 'student';
    return PanelCard(
      flush: true,
      title: 'Conversations & requests',
      actions: [
        OutlinedButton.icon(
          onPressed: () => _load(),
          icon: const Icon(Icons.refresh, size: 16),
          label: const Text('Refresh'),
        ),
        FilledButton(
          onPressed: widget.students.isEmpty
              ? null
              : () => showFormDialog(
                    context,
                    title: widget.startLabel,
                    submitLabel: 'Send',
                    initial: {
                      'studentId': widget.students.length == 1 ? widget.students.first.value : '',
                      'to': isFamily ? 'office' : 'class_teacher',
                      'category': 'general',
                      'subject': '',
                      'body': '',
                    },
                    fields: [
                      FormFieldSpec(name: 'studentId', label: role == 'parent' ? 'Which child is this about' : 'Student', type: FieldType.select, requiredField: true, options: widget.students),
                      if (isFamily)
                        const FormFieldSpec(
                          name: 'to',
                          label: 'Send to',
                          type: FieldType.select,
                          requiredField: true,
                          options: [
                            FieldOption(value: 'office', label: 'School office (Admin)'),
                            FieldOption(value: 'class_teacher', label: 'Class teacher'),
                          ],
                        ),
                      const FormFieldSpec(
                        name: 'category',
                        label: 'Type',
                        type: FieldType.select,
                        requiredField: true,
                        options: [
                          FieldOption(value: 'general', label: 'General'),
                          FieldOption(value: 'leave', label: 'Leave request'),
                          FieldOption(value: 'fees', label: 'Fees'),
                          FieldOption(value: 'documents', label: 'Documents'),
                        ],
                      ),
                      const FormFieldSpec(name: 'subject', label: 'Subject', requiredField: true),
                      const FormFieldSpec(name: 'body', label: 'Message', type: FieldType.textarea, requiredField: true),
                    ],
                    onSubmit: (v) async {
                      await widget.session.call('createThread', [v]);
                      appToast.success('Request sent');
                      await _load();
                    },
                  ),
          child: Text(widget.startLabel),
        ),
      ],
      child: AsyncPanel<List<Map<String, dynamic>>>(
        loading: _loading,
        error: _error,
        data: _rows,
        onRetry: _load,
        builder: (rows) => rows.isEmpty
            ? EmptyState(title: 'No conversations yet', subtitle: widget.emptyHint)
            : Column(
                children: [
                  for (final t in rows)
                    Builder(builder: (_) {
                      final msgs = ((t['messages'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
                      final last = msgs.isNotEmpty ? msgs.last : null;
                      final preview = last != null ? '\nLatest (${last['by'] ?? ''}): ${last['body'] ?? ''}' : '';
                      return ListTile(
                        onTap: () => _openThread(t),
                        title: Row(
                          children: [
                            Expanded(child: Text(t['subject'] as String, style: const TextStyle(color: KakshaColors.blue, fontWeight: FontWeight.w700))),
                            StatusBadge(value: t['status'] as String),
                          ],
                        ),
                        subtitle: Text(
                          '${t['category']} · ${t['studentName']} (${t['classLabel']}) · ${t['to'] == 'office' ? 'School office' : 'Class teacher'} · ${Formatting.fmtDateTime(t['lastAt'] as String?)}$preview',
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                        ),
                      );
                    }),
                ],
              ),
      ),
    );
  }
}

Future<void> showInvoiceDialog(
  BuildContext context, {
  required Map<String, dynamic> inv,
  required Map<String, dynamic> student,
  required Map<String, dynamic> school,
  Widget? extraAction,
}) {
  final payments = (inv['payments'] as List<dynamic>).cast<Map<String, dynamic>>();
  return showDialog<void>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text('Invoice ${inv['number']}', style: const TextStyle(fontWeight: FontWeight.w700)),
      content: SizedBox(
        width: 560,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(school['name'] as String, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                    Text(school['address'] as String? ?? '', style: const TextStyle(color: KakshaColors.muted, fontSize: 12)),
                  ]),
                  StatusBadge(value: inv['status'] as String),
                ],
              ),
              const Divider(height: 20),
              DetailList(items: [
                ('Student', '${student['name']}, ${student['classLabel']}'),
                ('Admission no.', (student['admissionNo'] ?? '').toString()),
                ('For', (inv['title'] ?? '').toString()),
                ('Issued', Formatting.fmtDate(inv['issuedOn'] as String?)),
                ('Due', Formatting.fmtDate(inv['dueOn'] as String?)),
                ('Amount', Formatting.fmtMoney(inv['amount'] as num)),
                ('Paid', Formatting.fmtMoney(inv['paid'] as num)),
                ('Balance', Formatting.fmtMoney(inv['balance'] as num)),
              ]),
              const SizedBox(height: 14),
              const Text('Receipts', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
              const SizedBox(height: 6),
              if (payments.isEmpty)
                const Text('No payments have been recorded against this invoice.', style: TextStyle(color: KakshaColors.muted))
              else
                for (var idx = 0; idx < payments.length; idx++)
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      'Slip #${idx + 1} · ${payments[idx]['receiptNo']} · ${payments[idx]['method']}',
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                    subtitle: Text(
                      '${Formatting.fmtDate(payments[idx]['paidOn'] as String?)} · Recorded by ${payments[idx]['recordedBy']}'
                      '${((payments[idx]['note'] as String?) ?? '').isNotEmpty ? ' · ${payments[idx]['note']}' : ''}',
                    ),
                    trailing: Text(Formatting.fmtMoney(payments[idx]['amount'] as num), style: const TextStyle(fontWeight: FontWeight.w700)),
                  ),
            ],
          ),
        ),
      ),
      actions: [
        ?extraAction,
        FilledButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
      ],
    ),
  );
}

class PasswordResetsPanel extends StatefulWidget {
  const PasswordResetsPanel({super.key, required this.session, this.intro});
  final SessionController session;
  final String? intro;

  @override
  State<PasswordResetsPanel> createState() => _PasswordResetsPanelState();
}

class _PasswordResetsPanelState extends State<PasswordResetsPanel> {
  List<Map<String, dynamic>>? _rows;
  bool _loading = true;
  Object? _error;
  String _find = '';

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
      final res = await widget.session.call('passwordResetTargets') as List<dynamic>;
      if (!mounted) return;
      setState(() {
        _rows = res.cast<Map<String, dynamic>>();
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return PanelCard(
      flush: true,
      title: 'Reset a forgotten password',
      actions: const [StatusBadge(value: 'info', labelOverride: 'Teachers & students')],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  widget.intro ?? 'A reset returns the account to 123456, signs them out everywhere, and requires a new password at next sign-in.',
                  style: const TextStyle(color: KakshaColors.muted, fontSize: 13),
                ),
                const SizedBox(height: 10),
                TextField(
                  decoration: const InputDecoration(labelText: 'Find a teacher or student', hintText: 'Name or user ID', prefixIcon: Icon(Icons.search)),
                  onChanged: (v) => setState(() => _find = v),
                ),
              ],
            ),
          ),
          AsyncPanel<List<Map<String, dynamic>>>(
            loading: _loading,
            error: _error,
            data: _rows,
            onRetry: _load,
            builder: (rows) {
              final filtered = rows.where((r) => '${r['name']} ${r['loginId']} ${r['role']}'.toLowerCase().contains(_find.toLowerCase())).toList();
              return ResponsiveTable<Map<String, dynamic>>(
                rows: filtered,
                empty: const EmptyState(title: 'No accounts match'),
                cols: [
                  TableCol(head: 'Name', lead: true, cell: (r) => Text(r['name'] as String)),
                  TableCol(head: 'Role', cell: (r) => Text(r['role'] == 'teacher' ? 'Teacher' : 'Student')),
                  TableCol(head: 'Sign-in', cell: (r) => Text(r['loginId'] as String)),
                  TableCol(head: 'Class', cell: (r) => Text((r['classLabel'] as String?)?.isNotEmpty == true ? r['classLabel'] as String : '—')),
                  TableCol(
                    head: 'Actions',
                    cell: (r) => OutlinedButton(
                      onPressed: () => showConfirmDialog(
                        context,
                        title: 'Reset password for ${r['name']}?',
                        message: '${r['name']} (${r['loginId']}) will be signed out everywhere and reset to 123456.',
                        confirmLabel: 'Reset to 123456',
                        danger: true,
                        onConfirm: () async {
                          final res = await widget.session.call('resetUserPassword', [r['id']]) as Map<String, dynamic>;
                          appToast.success('Password reset to ${res['temporaryPassword']} for ${res['name']}');
                          await _load();
                        },
                      ),
                      child: const Text('Reset password'),
                    ),
                  ),
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}

Future<void> showBulkImportDialog(
  BuildContext context, {
  required SessionController session,
  required String kind, // 'students' | 'teachers'
  List<String> classLabels = const [],
  required VoidCallback onImported,
}) {
  final textCtrl = TextEditingController();
  final sample = kind == 'students'
      ? [
          'name,dob,gender,class,admissionNo,address,guardianName,guardianRelation,guardianPhone,guardianEmail',
          'Aarav Sharma,2014-05-12,M,${classLabels.isNotEmpty ? classLabels.first : 'Grade 6-A'},,12 Station Road,Meera Sharma,Mother,+91 98111 11111,meera@example.com',
          'Diya Verma,2013-11-02,F,${classLabels.length > 1 ? classLabels[1] : (classLabels.isNotEmpty ? classLabels.first : 'Grade 6-A')},,8 Lake View,Sanjay Verma,Father,+91 98111 22222,sanjay@example.com',
        ].join('\n')
      : [
          'name,email,phone,employeeNo,joinedOn,status',
          'Ritu Singh,ritu.singh@example.com,+91 98111 33333,NEW-01,2024-06-01,active',
          'Imran Khan,imran.khan@example.com,+91 98111 44444,NEW-02,2025-04-15,active',
        ].join('\n');

  return showDialog<void>(
    context: context,
    builder: (ctx) {
      var busy = false;
      String? fileName;
      Map<String, dynamic>? result;

      return StatefulBuilder(
        builder: (ctx, setState) {
          final sheet = CsvUtil.parseSheet(textCtrl.text);
          final aliases = kind == 'students'
              ? {
                  'name': ['name', 'student name', 'full name'],
                  'dob': ['dob', 'date of birth', 'birth date'],
                  'gender': ['gender', 'sex'],
                  'class': ['class', 'class label', 'class name', 'class section'],
                  'grade': ['grade'],
                  'section': ['section'],
                  'admissionNo': ['admission no', 'admission no.', 'admission number'],
                  'address': ['address', 'home address'],
                  'guardianName': ['guardian name', 'parent name', 'guardian'],
                  'guardianRelation': ['guardian relation', 'relation', 'relationship'],
                  'guardianPhone': ['guardian phone', 'parent phone', 'phone'],
                  'guardianEmail': ['guardian email', 'parent email', 'email'],
                }
              : {
                  'name': ['name', 'teacher name', 'full name'],
                  'email': ['email', 'work email', 'e-mail'],
                  'phone': ['phone', 'telephone', 'mobile'],
                  'employeeNo': ['employee no', 'employee no.', 'employee number'],
                  'joinedOn': ['joined on', 'joining date', 'joined'],
                  'status': ['status', 'employment status'],
                };

          final mapped = CsvUtil.mapColumns(sheet.headers, aliases);
          List<Map<String, dynamic>> buildPayload() {
            return [
              for (var i = 0; i < sheet.rows.length; i++)
                if (kind == 'students')
                  () {
                    final r = sheet.rows[i];
                    String val(String f) => mapped.columns[f] != null ? (r[mapped.columns[f]] ?? '') : '';
                    final clsCombined = val('class').isNotEmpty ? val('class') : '${val('grade')} ${val('section')}'.trim();
                    return {
                      'row': i + 2,
                      'name': val('name'),
                      'dob': val('dob'),
                      'gender': val('gender'),
                      'class': clsCombined,
                      'admissionNo': val('admissionNo'),
                      'address': val('address'),
                      'guardianName': val('guardianName'),
                      'guardianRelation': val('guardianRelation'),
                      'guardianPhone': val('guardianPhone'),
                      'guardianEmail': val('guardianEmail'),
                    };
                  }()
                else
                  () {
                    final r = sheet.rows[i];
                    String val(String f) => mapped.columns[f] != null ? (r[mapped.columns[f]] ?? '') : '';
                    return {
                      'row': i + 2,
                      'name': val('name'),
                      'email': val('email'),
                      'phone': val('phone'),
                      'employeeNo': val('employeeNo'),
                      'joinedOn': val('joinedOn'),
                      'status': val('status'),
                    };
                  }(),
            ];
          }

          return AlertDialog(
            title: Text(kind == 'students' ? 'Import students' : 'Import teachers', style: const TextStyle(fontWeight: FontWeight.w700)),
            content: SizedBox(
              width: 680,
              child: SingleChildScrollView(
                child: result != null
                    ? Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          CalloutBanner(
                            tone: (result!['failed'] as num) > 0 ? BadgeTone.warn : BadgeTone.info,
                            title: '${result!['created']} imported${(result!['failed'] as num) > 0 ? ', ${result!['failed']} failed' : ''}',
                            message: 'Initial password for every new account: ${result!['initialPassword']}. Users must change it at first sign-in.',
                          ),
                          const SizedBox(height: 10),
                          for (final err in (result!['errors'] as List<dynamic>).cast<Map<String, dynamic>>())
                            Text('Row ${err['row']}: ${err['message']}', style: const TextStyle(color: KakshaColors.bad, fontSize: 12.5)),
                          const SizedBox(height: 10),
                          for (final acc in (result!['accounts'] as List<dynamic>).cast<Map<String, dynamic>>())
                            ListTile(
                              dense: true,
                              contentPadding: EdgeInsets.zero,
                              title: Text('${acc['name']} (${acc['role']})'),
                              subtitle: Text('${acc['loginId']} · ${acc['email']}'),
                            ),
                        ],
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Text('Upload a CSV/TSV file or paste spreadsheet rows below. First row must be column headers.', style: TextStyle(color: KakshaColors.muted, fontSize: 13)),
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: [
                              OutlinedButton.icon(
                                onPressed: () async {
                                  final picked = await FilePicker.pickFile(
                                    type: FileType.custom,
                                    allowedExtensions: ['csv', 'tsv', 'txt'],
                                  );
                                  if (picked != null) {
                                    final bytes = await picked.readAsBytes();
                                    textCtrl.text = utf8.decode(bytes);
                                    setState(() => fileName = picked.name);
                                  }
                                },
                                icon: const Icon(Icons.upload_file, size: 16),
                                label: Text(fileName ?? 'Pick CSV / TSV file'),
                              ),
                              TextButton(
                                onPressed: () => setState(() => textCtrl.text = sample),
                                child: const Text('Load sample rows'),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          TextField(
                            controller: textCtrl,
                            maxLines: 7,
                            style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
                            decoration: const InputDecoration(labelText: 'CSV / TSV rows'),
                            onChanged: (_) => setState(() {}),
                          ),
                          if (sheet.headers.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(top: 8),
                              child: Text('${sheet.rows.length} data row(s) detected.', style: const TextStyle(color: KakshaColors.muted, fontSize: 12.5)),
                            ),
                        ],
                      ),
              ),
            ),
            actions: [
              if (result != null)
                FilledButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close'))
              else ...[
                OutlinedButton(onPressed: busy ? null : () => Navigator.of(ctx).pop(), child: const Text('Cancel')),
                FilledButton(
                  onPressed: busy || sheet.rows.isEmpty
                      ? null
                      : () async {
                          setState(() => busy = true);
                          try {
                            final payload = buildPayload();
                            final res = await session.call(
                              kind == 'students' ? 'importStudents' : 'importTeachers',
                              [payload],
                            ) as Map<String, dynamic>;
                            if ((res['created'] as num) > 0) {
                              appToast.success('${res['created']} ${kind == 'students' ? 'students' : 'teachers'} imported');
                            }
                            if ((res['failed'] as num) > 0) {
                              appToast.warning('${res['failed']} row(s) could not be imported');
                            }
                            onImported();
                            if (ctx.mounted) setState(() { result = res; busy = false; });
                          } catch (e) {
                            appToast.error(e.toString());
                            if (ctx.mounted) setState(() => busy = false);
                          }
                        },
                  child: Text(busy ? 'Importing…' : 'Import ${sheet.rows.length} row(s)'),
                ),
              ],
            ],
          );
        },
      );
    },
  );
}
