import 'package:flutter/material.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';
import '../shared/shared_features.dart';

class FacultyCalendarScreen extends StatefulWidget {
  const FacultyCalendarScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<FacultyCalendarScreen> createState() => _FacultyCalendarScreenState();
}

class _FacultyCalendarScreenState extends State<FacultyCalendarScreen> {
  List<Map<String, dynamic>> _events = [];
  String? _error;
  bool _loading = true;

  bool get _editsTeacher => widget.session.me?.school?.calendarEditors['teacher'] == widget.session.me?.user.teacherId;
  bool get _editsStudent => widget.session.me?.school?.calendarEditors['student'] == widget.session.me?.user.teacherId;
  bool get _canEditAny => _editsTeacher || _editsStudent;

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
      await widget.session.refresh();
      final res = await widget.session.call('listEvents');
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

  Future<void> _openEventForm([Map<String, dynamic>? ev]) async {
    final calOptions = <FieldOption>[
      if (_editsTeacher) const FieldOption(value: 'teacher', label: 'Teacher calendar'),
      if (_editsStudent) const FieldOption(value: 'student', label: 'Student calendar'),
    ];
    if (calOptions.isEmpty) return;

    await showFormDialog(
      context,
      title: ev == null ? 'Add calendar event' : 'Edit calendar event',
      initial: {
        'title': ev?['title'] ?? '',
        'date': ev?['date'] ?? Formatting.todayIso(),
        'type': ev?['type'] ?? 'event',
        'calendar': ev?['calendar'] ?? calOptions.first.value,
        'details': ev?['details'] ?? '',
      },
      fields: [
        const FormFieldSpec(name: 'title', label: 'Event title', requiredField: true),
        const FormFieldSpec(name: 'date', label: 'Date', type: FieldType.date, requiredField: true),
        FormFieldSpec(name: 'calendar', label: 'Calendar', type: FieldType.select, requiredField: true, options: calOptions),
        const FormFieldSpec(
          name: 'type',
          label: 'Type',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'event', label: 'Event / Meeting'),
            FieldOption(value: 'holiday', label: 'Holiday'),
            FieldOption(value: 'exam', label: 'Exam'),
            FieldOption(value: 'deadline', label: 'Deadline'),
          ],
        ),
        const FormFieldSpec(name: 'details', label: 'Details', type: FieldType.textarea),
      ],
      onSubmit: (v) async {
        await widget.session.call('saveEvent', [v, if (ev != null) ev['id']]);
        appToast.success(ev == null ? 'Calendar event added' : 'Calendar event updated');
        await _load();
      },
    );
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
          PageHeader(
            title: 'School calendar',
            subtitle: _canEditAny ? 'You are assigned as calendar editor for your school' : 'Upcoming events and holidays',
            actions: [
              if (_canEditAny)
                FilledButton.icon(onPressed: () => _openEventForm(), icon: const Icon(Icons.add, size: 16), label: const Text('Add event')),
            ],
          ),
          PanelCard(
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: rows,
              empty: const EmptyState(title: 'No calendar events yet'),
              cols: [
                TableCol(head: 'Date', cell: (e) => Text(Formatting.fmtDate(e['date'] as String?))),
                TableCol(head: 'Title', lead: true, cell: (e) => Text(e['title'] as String? ?? '')),
                TableCol(head: 'Calendar', cell: (e) => StatusBadge(value: e['calendar'] as String? ?? 'teacher')),
                TableCol(head: 'Type', cell: (e) => StatusBadge(value: e['type'] as String? ?? 'event')),
                TableCol(head: 'Details', cell: (e) => Text((e['details'] as String?)?.isNotEmpty == true ? e['details'] as String : '—')),
                if (_canEditAny)
                  TableCol(
                    head: 'Actions',
                    cell: (e) {
                      final cal = e['calendar'] as String? ?? 'teacher';
                      final canRow = (cal == 'teacher' && _editsTeacher) || (cal == 'student' && _editsStudent);
                      if (!canRow) return const SizedBox.shrink();
                      return Wrap(
                        spacing: 4,
                        children: [
                          TextButton(onPressed: () => _openEventForm(e), child: const Text('Edit')),
                          TextButton(
                            onPressed: () => showConfirmDialog(
                              context,
                              title: 'Remove calendar entry?',
                              message: 'Remove "${e['title']}" from the $cal calendar?',
                              confirmLabel: 'Remove',
                              danger: true,
                              onConfirm: () async {
                                await widget.session.call('deleteEvent', [e['id']]);
                                appToast.success('Calendar event removed');
                                await _load();
                              },
                            ),
                            child: const Text('Delete', style: TextStyle(color: KakshaColors.bad)),
                          ),
                        ],
                      );
                    },
                  ),
              ],
            ),
          ),
          if (_editsTeacher) ...[
            const SizedBox(height: 16),
            PasswordResetsPanel(
              session: widget.session,
              intro: 'As the assigned Teacher Calendar & Timetable editor, you can help teachers and students reset forgotten passwords.',
            ),
          ],
        ],
      ),
    );
  }
}
