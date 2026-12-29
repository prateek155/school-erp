import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';
import '../shared/shared_features.dart';

class AdminClassesScreen extends StatefulWidget {
  const AdminClassesScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminClassesScreen> createState() => _AdminClassesScreenState();
}

class _AdminClassesScreenState extends State<AdminClassesScreen> {
  Map<String, dynamic>? _ref;
  String? _selectedClassId;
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
      final res = Map<String, dynamic>.from(await widget.session.call('reference') as Map);
      final classes = ((res['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      if (mounted) {
        setState(() {
          _ref = res;
          if (_selectedClassId == null || !classes.any((c) => c['id'] == _selectedClassId)) {
            _selectedClassId = classes.isNotEmpty ? classes.first['id'] as String : null;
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

  Future<void> _saveClass([Map<String, dynamic>? cls]) async {
    final teachers = ((_ref?['teachers'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    await showFormDialog(
      context,
      title: cls == null ? 'Add class' : 'Edit class',
      initial: {
        'grade': cls?['grade'] ?? '',
        'section': cls?['section'] ?? 'A',
        'room': cls?['room'] ?? '',
        'classTeacherId': cls?['classTeacherId'] ?? '',
      },
      fields: [
        FormFieldSpec(
          name: 'grade',
          label: 'Class / Grade',
          requiredField: true,
          maxLength: 40,
          placeholder: 'e.g. Grade 6',
          validator: (v, _) {
            final s = (v ?? '').toString().trim();
            if (s.startsWith('-') || !RegExp(r'[A-Za-z0-9]').hasMatch(s)) {
              return 'Enter a valid class or grade name (e.g. Grade 6).';
            }
            return null;
          },
        ),
        FormFieldSpec(
          name: 'section',
          label: 'Section',
          requiredField: true,
          maxLength: 8,
          placeholder: 'e.g. A',
          validator: (v, _) {
            final s = (v ?? '').toString().trim();
            if (s.length > 8) return 'Keep section up to 8 characters.';
            return null;
          },
        ),
        const FormFieldSpec(name: 'room', label: 'Room', placeholder: 'e.g. Room 204'),
        FormFieldSpec(
          name: 'classTeacherId',
          label: 'Class teacher',
          type: FieldType.select,
          options: [
            const FieldOption(value: '', label: 'Unassigned'),
            for (final t in teachers) FieldOption(value: t['id'] as String, label: t['name'] as String),
          ],
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('saveClass', [v, if (cls != null) cls['id']]);
        appToast.success(cls == null ? 'Class added' : 'Class updated');
        await _load();
      },
    );
  }

  Future<void> _addSubject() async {
    await showFormDialog(
      context,
      title: 'Add subject',
      initial: const {'name': '', 'code': ''},
      fields: [
        const FormFieldSpec(name: 'name', label: 'Subject name', requiredField: true, maxLength: 60, placeholder: 'e.g. Mathematics'),
        FormFieldSpec(
          name: 'code',
          label: 'Short code',
          requiredField: true,
          maxLength: 10,
          placeholder: 'e.g. MAT',
          validator: (v, _) {
            final s = (v ?? '').toString().trim().toUpperCase();
            if (!RegExp(r'^[A-Z0-9_-]{2,10}$').hasMatch(s)) {
              return 'Use 2 to 10 letters, digits, - or _ (e.g. MAT).';
            }
            return null;
          },
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('saveSubject', [v]);
        appToast.success('Subject added');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final classes = ((_ref?['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final subjects = ((_ref?['subjects'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final teachers = ((_ref?['teachers'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final teaching = ((_ref?['teaching'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();

    Map<String, dynamic>? selectedClass;
    for (final c in classes) {
      if (c['id'] == _selectedClassId) {
        selectedClass = c;
        break;
      }
    }

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _ref,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Classes & subjects',
            subtitle: '${classes.length} classes · ${subjects.length} subjects',
            actions: [
              OutlinedButton.icon(onPressed: _addSubject, icon: const Icon(Icons.book_outlined, size: 16), label: const Text('Add subject')),
              FilledButton.icon(onPressed: () => _saveClass(), icon: const Icon(Icons.add, size: 16), label: const Text('Add class')),
            ],
          ),
          PanelCard(
            title: 'Classes',
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: classes,
              empty: const EmptyState(title: 'No classes yet', subtitle: 'Add your first class to begin enrolling students.'),
              cols: [
                TableCol(
                  head: 'Class',
                  lead: true,
                  cell: (c) => InkWell(
                    onTap: () => setState(() => _selectedClassId = c['id'] as String),
                    child: Text(
                      c['label'] as String? ?? '',
                      style: TextStyle(
                        color: KakshaColors.blue,
                        fontWeight: c['id'] == _selectedClassId ? FontWeight.w800 : FontWeight.w600,
                      ),
                    ),
                  ),
                ),
                TableCol(head: 'Room', cell: (c) => Text((c['room'] as String?)?.isNotEmpty == true ? c['room'] as String : '—')),
                TableCol(head: 'Class teacher', cell: (c) => Text((c['classTeacher'] as String?)?.isNotEmpty == true ? c['classTeacher'] as String : 'Unassigned')),
                TableCol(head: 'Students', numeric: true, cell: (c) => Text('${c['students'] ?? 0}')),
                TableCol(
                  head: 'Actions',
                  cell: (c) => Wrap(
                    spacing: 4,
                    children: [
                      TextButton(onPressed: () => setState(() => _selectedClassId = c['id'] as String), child: const Text('Subjects')),
                      TextButton(onPressed: () => _saveClass(c), child: const Text('Edit')),
                      if (((c['students'] as num?) ?? 0) > 0)
                        Tooltip(
                          message: 'Move ${c['students']} enrolled student(s) before deleting this class.',
                          child: const TextButton(onPressed: null, child: Text('Delete')),
                        )
                      else
                        TextButton(
                          style: TextButton.styleFrom(foregroundColor: KakshaColors.bad),
                          onPressed: () => showConfirmDialog(
                            context,
                            title: 'Delete class?',
                            message: 'Delete ${c['label']}? Classes with attendance history cannot be deleted.',
                            confirmLabel: 'Delete',
                            danger: true,
                            onConfirm: () async {
                              await widget.session.call('deleteClass', [c['id']]);
                              appToast.success('Class deleted');
                              await _load();
                            },
                          ),
                          child: const Text('Delete'),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          if (selectedClass != null)
            PanelCard(
              title: 'Subject teachers for ${selectedClass['label']}',
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: subjects,
                empty: const EmptyState(title: 'No subjects added yet'),
                cols: [
                  TableCol(head: 'Subject', lead: true, cell: (s) => Text('${s['name']} (${s['code']})')),
                  TableCol(
                    head: 'Assigned teacher',
                    cell: (s) {
                      final match = teaching.where((t) => t['classId'] == selectedClass!['id'] && t['subjectId'] == s['id']).toList();
                      final currentTid = match.isNotEmpty ? (match.first['teacherId'] as String? ?? '') : '';
                      return CompactSelect(
                        width: 230,
                        fieldKey: ValueKey('${selectedClass!['id']}_${s['id']}_$currentTid'),
                        value: currentTid,
                        items: [
                          const DropdownMenuItem(value: '', child: Text('Not taught / unassigned')),
                          for (final t in teachers) DropdownMenuItem(value: t['id'] as String, child: Text(t['name'] as String)),
                        ],
                        onChanged: (v) async {
                          try {
                            await widget.session.call('setTeaching', [selectedClass!['id'], s['id'], v ?? '']);
                            appToast.success('Teaching assignment saved');
                            await _load();
                          } catch (e) {
                            appToast.error(e.toString());
                          }
                        },
                      );
                    },
                  ),
                  TableCol(
                    head: '',
                    cell: (s) => TextButton(
                      onPressed: () => showConfirmDialog(
                        context,
                        title: 'Delete subject?',
                        message: 'Remove ${s['name']} (${s['code']})? Subjects with marks or homework cannot be deleted.',
                        confirmLabel: 'Delete',
                        danger: true,
                        onConfirm: () async {
                          await widget.session.call('deleteSubject', [s['id']]);
                          appToast.success('Subject deleted');
                          await _load();
                        },
                      ),
                      child: const Text('Delete', style: TextStyle(color: KakshaColors.bad)),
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

class AdminAttendanceScreen extends StatefulWidget {
  const AdminAttendanceScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminAttendanceScreen> createState() => _AdminAttendanceScreenState();
}

class _AdminAttendanceScreenState extends State<AdminAttendanceScreen> {
  String _date = Formatting.todayIso();
  String _classFilter = '';
  String? _openClassId;
  Map<String, dynamic>? _overview;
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
      final res = Map<String, dynamic>.from(await widget.session.call('attendanceOverview', [_date]) as Map);
      if (mounted) {
        setState(() {
          _overview = res;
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

  Future<void> _pickDate() async {
    final init = Formatting.parseIso(_date) ?? DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: init,
      firstDate: DateTime(2020),
      lastDate: DateTime.now(),
    );
    if (picked != null) {
      _date = Formatting.toIso(picked);
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final ov = _overview;
    final classes = ((ov?['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final allRegisters = ((ov?['registers'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final registers = allRegisters.where((r) => _classFilter.isEmpty || r['classId'] == _classFilter).toList();

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: ov,
      onRetry: _load,
      builder: (data) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Class attendance',
            subtitle: Formatting.fmtDate(_date, style: 'long'),
            actions: [
              if (classes.isNotEmpty)
                CompactSelect(
                  width: 190,
                  value: _classFilter,
                  labelText: 'Class',
                  items: [
                    const DropdownMenuItem(value: '', child: Text('All classes')),
                    for (final c in classes)
                      DropdownMenuItem(value: c['classId'] as String, child: Text(c['label'] as String)),
                  ],
                  onChanged: (v) => setState(() => _classFilter = v ?? ''),
                ),
              OutlinedButton.icon(
                onPressed: _pickDate,
                icon: const Icon(Icons.calendar_today_outlined, size: 16),
                label: Text(_date == Formatting.todayIso() ? 'Today (${Formatting.fmtDate(_date, style: 'short')})' : Formatting.fmtDate(_date)),
              ),
              OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh, size: 16), label: const Text('Refresh')),
            ],
          ),
          if (data['workingDay'] != true) ...[
            const CalloutBanner(
              tone: BadgeTone.info,
              message: 'This date is outside the configured school working days.',
            ),
            const SizedBox(height: 16),
          ],
          PanelCard(
            title: 'Daily class register status (${registers.length})',
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: registers,
              empty: const EmptyState(
                title: 'No classes configured yet',
                subtitle: 'Create classes and assign a Class Teacher in Timetable or Classes & subjects to mark daily class attendance.',
              ),
              cols: [
                TableCol(head: 'Class', lead: true, cell: (r) => Text(r['classLabel'] as String? ?? '')),
                TableCol(head: 'Class teacher', cell: (r) => Text(r['classTeacher'] as String? ?? 'Unassigned')),
                TableCol(head: 'Students', numeric: true, cell: (r) => Text('${r['strength'] ?? 0}')),
                TableCol(
                  head: 'Status',
                  cell: (r) => StatusBadge(value: r['taken'] == true ? 'taken' : 'waiting', labelOverride: r['taken'] == true ? 'Taken' : 'Waiting'),
                ),
                TableCol(
                  head: 'Present / Absent',
                  cell: (r) {
                    final cnt = r['counts'] as Map<String, dynamic>?;
                    if (cnt == null) return const Text('—');
                    return Text('P ${cnt['present'] ?? 0} · A ${cnt['absent'] ?? 0} · L ${cnt['leave'] ?? 0}');
                  },
                ),
                TableCol(
                  head: '',
                  cell: (r) => OutlinedButton(
                    onPressed: () => setState(() => _openClassId = r['classId'] as String),
                    child: Text(r['taken'] == true ? 'Review / edit' : 'Take register'),
                  ),
                ),
              ],
            ),
          ),
          if (_openClassId != null) ...[
            const SizedBox(height: 16),
            AttendanceRegisterPanel(
              key: ValueKey('${_openClassId}_$_date'),
              session: widget.session,
              classId: _openClassId!,
              date: _date,
              onSaved: _load,
            ),
          ],
        ],
      ),
    );
  }
}

class AdminTimetableScreen extends StatefulWidget {
  const AdminTimetableScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminTimetableScreen> createState() => _AdminTimetableScreenState();
}

class _AdminTimetableScreenState extends State<AdminTimetableScreen> {
  Map<String, dynamic>? _ref;
  String? _classId;
  Map<String, dynamic>? _tt;
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load([String? nextClassId]) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final ref = Map<String, dynamic>.from(await widget.session.call('reference') as Map);
      final classes = ((ref['timetableClasses'] as List<dynamic>?) ?? (ref['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
      final cid = nextClassId ?? _classId ?? (classes.isNotEmpty ? classes.first['id'] as String : null);
      Map<String, dynamic>? tt;
      if (cid != null) {
        tt = Map<String, dynamic>.from(await widget.session.call('timetable', [{'classId': cid}]) as Map);
      }
      if (mounted) {
        setState(() {
          _ref = ref;
          _classId = cid;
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
    final cid = _classId;
    if (cid == null || _ref == null) return;
    final subjects = ((_ref!['subjects'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final teachers = ((_ref!['teachers'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    if (subjects.isEmpty || teachers.isEmpty) {
      appToast.warning('Add at least one subject and one active faculty member before scheduling periods.');
      return;
    }

    await showFormDialog(
      context,
      title: '${Formatting.dayNames[day]} · Period $period',
      intro: 'Assign the subject and teaching faculty for this period. Daily class attendance is controlled by the Class Teacher assigned to the class.',
      initial: {
        'subjectId': current?['subjectId'] ?? '',
        'teacherId': current?['teacherId'] ?? teachers.first['id'],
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
          label: 'Assigned faculty',
          type: FieldType.select,
          requiredField: true,
          showIf: (v) => (v['subjectId'] ?? '').toString().isNotEmpty,
          hint: 'Faculty assigned here sees this period in their timetable, homework, and exam marks.',
          options: [
            for (final t in teachers) FieldOption(value: t['id'] as String, label: t['name'] as String),
          ],
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('setTimetableSlot', [
          {'classId': cid, 'day': day, 'period': period, 'subjectId': v['subjectId'] ?? '', 'teacherId': v['teacherId'] ?? ''}
        ]);
        appToast.success('Timetable period saved & faculty assigned');
        await _load(cid);
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final classes = ((_ref?['classes'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: _tt ?? _ref,
      onRetry: () => _load(),
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Timetable',
            subtitle: 'Click any cell to assign or clear a period',
            actions: [
              if (classes.length >= 2 && _classId != null)
                OutlinedButton.icon(
                  onPressed: () async {
                    final others = [
                      for (final c in classes)
                        if (c['id'] != _classId) FieldOption(value: c['id'] as String, label: c['label'] as String),
                    ];
                    await showFormDialog(
                      context,
                      title: 'Copy timetable from another class',
                      intro: 'Copies periods where the assigned faculty does not clash with another class.',
                      submitLabel: 'Copy periods',
                      initial: {'fromClassId': others.first.value},
                      fields: [
                        FormFieldSpec(name: 'fromClassId', label: 'Source class', type: FieldType.select, requiredField: true, options: others),
                      ],
                      onSubmit: (v) async {
                        final res = Map<String, dynamic>.from(
                          await widget.session.call('copyTimetable', [v['fromClassId'], _classId]) as Map,
                        );
                        final skipped = (res['skippedClashes'] as num?)?.toInt() ?? 0;
                        appToast.success(
                          'Copied ${res['copied'] ?? 0} periods${skipped > 0 ? ' ($skipped skipped due to teacher clash)' : ''}',
                        );
                        await _load(_classId);
                      },
                    );
                  },
                  icon: const Icon(Icons.copy_all_outlined, size: 16),
                  label: const Text('Copy from class'),
                ),
              if (classes.isNotEmpty)
                CompactSelect(
                  width: 210,
                  value: _classId,
                  items: [for (final c in classes) DropdownMenuItem(value: c['id'] as String, child: Text(c['label'] as String))],
                  onChanged: (v) {
                    if (v != null) _load(v);
                  },
                ),
            ],
          ),
          if (_tt == null)
            const EmptyState(title: 'No classes yet', subtitle: 'Create a class before configuring its timetable.')
          else ...[
            Builder(
              builder: (context) {
                final teachers = ((_ref?['teachers'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
                final currentCls = classes.where((c) => c['id'] == _classId).firstOrNull;
                final currentCtId = (currentCls?['classTeacherId'] as String?) ?? '';
                return Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: PanelCard(
                    title: 'Class teacher for ${currentCls?['label'] ?? 'selected class'} (Attendance permission)',
                    child: Wrap(
                      spacing: 16,
                      runSpacing: 12,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        CompactSelect(
                          width: 260,
                          fieldKey: ValueKey('ct_${_classId}_$currentCtId'),
                          value: teachers.any((t) => t['id'] == currentCtId) ? currentCtId : '',
                          labelText: 'Class teacher',
                          items: [
                            const DropdownMenuItem(value: '', child: Text('Unassigned (Office only)')),
                            for (final t in teachers) DropdownMenuItem(value: t['id'] as String, child: Text(t['name'] as String)),
                          ],
                          onChanged: (v) async {
                            if (v == null || _classId == null) return;
                            try {
                              await widget.session.call('setClassTeacher', [_classId, v]);
                              appToast.success(v.isEmpty ? 'Class teacher unassigned' : 'Class teacher assigned — attendance enabled for that faculty');
                              await _load(_classId);
                            } catch (e) {
                              appToast.error(e.toString());
                            }
                          },
                        ),
                        const SizedBox(
                          width: 440,
                          child: Text(
                            'Only this appointed Class Teacher (and School Admin) can mark daily attendance for this class.',
                            style: TextStyle(fontSize: 13, color: KakshaColors.muted),
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
            if (((_tt!['slots'] as List<dynamic>?) ?? []).isEmpty)
              const Padding(
                padding: EdgeInsets.only(bottom: 12),
                child: CalloutBanner(
                  tone: BadgeTone.info,
                  message: 'No periods scheduled for this class yet. Assign the Class Teacher above for attendance, and click any period cell below (or use Copy from class) to build the schedule.',
                ),
              ),
            PanelCard(
              flush: true,
              child: TimetableGridView(data: _tt!, showField: 'teacherName', onCellTap: _editSlot),
            ),
          ],
        ],
      ),
    );
  }
}

class AdminExamsScreen extends StatefulWidget {
  const AdminExamsScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminExamsScreen> createState() => _AdminExamsScreenState();
}

class _AdminExamsScreenState extends State<AdminExamsScreen> {
  List<Map<String, dynamic>> _exams = [];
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
      final res = await Future.wait([widget.session.call('listExams'), widget.session.call('reference')]);
      final ref = Map<String, dynamic>.from(res[1] as Map);
      if (mounted) {
        setState(() {
          _exams = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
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

  Future<void> _saveExam([Map<String, dynamic>? ex]) async {
    final classOpts = [for (final c in _classes) FieldOption(value: c['id'] as String, label: c['label'] as String)];
    if (classOpts.isEmpty) {
      appToast.warning('Create classes first before scheduling an exam.');
      return;
    }
    await showFormDialog(
      context,
      title: ex == null ? 'Schedule exam' : 'Edit exam',
      initial: {
        'name': ex?['name'] ?? '',
        'classIds': ((ex?['classIds'] as List<dynamic>?) ?? [for (final c in _classes) c['id']]).map((e) => e.toString()).toList(),
        'start': ex?['start'] ?? Formatting.todayIso(),
        'end': ex?['end'] ?? Formatting.addDays(Formatting.todayIso(), 5),
        'maxMarks': (ex?['maxMarks'] ?? 100).toString(),
      },
      fields: [
        const FormFieldSpec(name: 'name', label: 'Exam name', requiredField: true, placeholder: 'e.g. Unit Test 2'),
        FormFieldSpec(name: 'classIds', label: 'Classes included', type: FieldType.multiCheck, requiredField: true, options: classOpts),
        const FormFieldSpec(name: 'start', label: 'Start date', type: FieldType.date, requiredField: true),
        FormFieldSpec(
          name: 'end',
          label: 'End date',
          type: FieldType.date,
          requiredField: true,
          validator: (v, all) {
            final start = (all['start'] ?? '').toString().trim();
            final end = (v ?? '').toString().trim();
            if (start.isNotEmpty && end.compareTo(start) < 0) return 'End date cannot be before start date.';
            return null;
          },
        ),
        FormFieldSpec(
          name: 'maxMarks',
          label: 'Max marks per subject',
          type: FieldType.number,
          requiredField: true,
          validator: (v, _) {
            final n = double.tryParse((v ?? '').toString().trim());
            if (n == null || n <= 0 || n > 1000) return 'Enter maximum marks between 1 and 1000.';
            return null;
          },
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('saveExam', [
          {
            'name': v['name'],
            'classIds': v['classIds'],
            'start': v['start'],
            'end': v['end'],
            'maxMarks': int.tryParse('${v['maxMarks']}') ?? 100,
          },
          if (ex != null) ex['id'],
        ]);
        appToast.success(ex == null ? 'Exam scheduled' : 'Exam updated');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _exams,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Exams & results',
            subtitle: '${_exams.length} exams in this school',
            actions: [
              FilledButton.icon(onPressed: () => _saveExam(), icon: const Icon(Icons.add, size: 16), label: const Text('Schedule exam')),
            ],
          ),
          PanelCard(
            flush: true,
            child: ExamTableWidget(rows: _exams, basePath: '/school-admin/exams'),
          ),
        ],
      ),
    );
  }
}

class AdminExamDetailScreen extends StatefulWidget {
  const AdminExamDetailScreen({super.key, required this.session, required this.examId});
  final SessionController session;
  final String examId;

  @override
  State<AdminExamDetailScreen> createState() => _AdminExamDetailScreenState();
}

class _AdminExamDetailScreenState extends State<AdminExamDetailScreen> {
  final _key = UniqueKey();

  @override
  Widget build(BuildContext context) {
    return ExamDetailScreen(
      key: _key,
      session: widget.session,
      examId: widget.examId,
      basePath: '/school-admin/exams',
      backLabel: 'Exams',
      actionsBuilder: (exam, reload) {
        final st = exam['status'] as String? ?? 'scheduled';
        return [
          if (st == 'scheduled')
            FilledButton(
              onPressed: () async {
                try {
                  await widget.session.call('setExamStatus', [exam['id'], 'marks_entry']);
                  appToast.success('Marks entry opened for teachers');
                  reload();
                } catch (e) {
                  appToast.error(e.toString());
                }
              },
              child: const Text('Open marks entry'),
            ),
          if (st == 'marks_entry') ...[
            OutlinedButton(
              onPressed: () async {
                try {
                  await widget.session.call('setExamStatus', [exam['id'], 'scheduled']);
                  appToast.info('Returned to scheduled');
                  reload();
                } catch (e) {
                  appToast.error(e.toString());
                }
              },
              child: const Text('Close marks entry'),
            ),
            FilledButton(
              onPressed: () => showConfirmDialog(
                context,
                title: 'Publish exam results?',
                message: 'Publishing makes report cards visible to students and parents and sends a push notification.',
                confirmLabel: 'Publish results',
                onConfirm: () async {
                  await widget.session.call('setExamStatus', [exam['id'], 'published']);
                  appToast.success('Results published and families notified');
                  reload();
                },
              ),
              child: const Text('Publish results'),
            ),
          ],
          if (st == 'published')
            OutlinedButton(
              onPressed: () async {
                try {
                  await widget.session.call('setExamStatus', [exam['id'], 'marks_entry']);
                  appToast.info('Results unpublished (marks entry reopened)');
                  reload();
                } catch (e) {
                  appToast.error(e.toString());
                }
              },
              child: const Text('Unpublish'),
            ),
          if (st != 'published')
            OutlinedButton(
              onPressed: () => showConfirmDialog(
                context,
                title: 'Delete exam?',
                message: 'Delete "${exam['name']}" and all marks recorded for it?',
                confirmLabel: 'Delete exam',
                danger: true,
                onConfirm: () async {
                  await widget.session.call('deleteExam', [exam['id']]);
                  appToast.success('Exam deleted');
                  if (context.mounted) context.go('/school-admin/exams');
                },
              ),
              child: const Text('Delete', style: TextStyle(color: KakshaColors.bad)),
            ),
        ];
      },
    );
  }
}

class AdminHomeworkScreen extends StatelessWidget {
  const AdminHomeworkScreen({super.key, required this.session});
  final SessionController session;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const PageHeader(title: 'Homework', subtitle: 'View, set, edit, or remove homework across classes'),
        HomeworkPanel(session: session, manage: true),
      ],
    );
  }
}
