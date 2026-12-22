import 'package:flutter/material.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../../domain/models.dart';
import '../core/widgets.dart';
import '../shared/shared_features.dart';

class AdminAccountsScreen extends StatefulWidget {
  const AdminAccountsScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminAccountsScreen> createState() => _AdminAccountsScreenState();
}

class _AdminAccountsScreenState extends State<AdminAccountsScreen> {
  List<Map<String, dynamic>> _users = [];
  List<Map<String, dynamic>> _classes = [];
  String _roleFilter = '';
  String _search = '';
  int _page = 0;
  static const int _pageSize = 25;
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
      final res = await Future.wait([widget.session.call('listUsers'), widget.session.call('reference')]);
      final ref = Map<String, dynamic>.from(res[1] as Map);
      if (mounted) {
        setState(() {
          _users = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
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

  Future<void> _editExtraAccess(Map<String, dynamic> u) async {
    final classOpts = [for (final c in _classes) FieldOption(value: c['id'] as String, label: c['label'] as String)];
    await showFormDialog(
      context,
      title: 'Extra class access · ${u['name']}',
      intro: 'Allow this teacher to take attendance or view rosters for additional classes beyond their assigned timetable.',
      initial: {
        'extraClassIds': ((u['extraClassIds'] as List<dynamic>?) ?? []).map((e) => e.toString()).toList(),
      },
      fields: [
        FormFieldSpec(name: 'extraClassIds', label: 'Additional classes', type: FieldType.multiCheck, options: classOpts),
      ],
      onSubmit: (v) async {
        await widget.session.call('setExtraAccess', [u['id'], v['extraClassIds'] ?? []]);
        appToast.success('Additional class access updated');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final meId = widget.session.me?.user.id;
    final q = _search.trim().toLowerCase();
    final filtered = _users.where((u) {
      if (_roleFilter.isNotEmpty && u['role'] != _roleFilter) return false;
      if (q.isNotEmpty) {
        final hay = '${u['name'] ?? ''} ${u['loginId'] ?? ''} ${u['email'] ?? ''} ${u['linked'] ?? ''}'.toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();
    final totalPages = filtered.isEmpty ? 1 : ((filtered.length - 1) ~/ _pageSize) + 1;
    final currentPage = _page.clamp(0, totalPages - 1);
    final pageRows = filtered.skip(currentPage * _pageSize).take(_pageSize).toList();

    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _users,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'Accounts & access',
            subtitle: '${filtered.length} of ${_users.length} user accounts',
            actions: [
              SizedBox(
                width: 240,
                child: TextField(
                  decoration: const InputDecoration(
                    hintText: 'Search name, sign-in ID, email…',
                    prefixIcon: Icon(Icons.search, size: 18),
                  ),
                  onChanged: (v) => setState(() {
                    _search = v;
                    _page = 0;
                  }),
                ),
              ),
              CompactSelect(
                width: 190,
                value: _roleFilter,
                items: const [
                  DropdownMenuItem(value: '', child: Text('All roles')),
                  DropdownMenuItem(value: 'admin', child: Text('School Admin')),
                  DropdownMenuItem(value: 'teacher', child: Text('Faculty / Teacher')),
                  DropdownMenuItem(value: 'parent', child: Text('Parent')),
                  DropdownMenuItem(value: 'student', child: Text('Student')),
                ],
                onChanged: (v) => setState(() {
                  _roleFilter = v ?? '';
                  _page = 0;
                }),
              ),
            ],
          ),
          PanelCard(
            flush: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ResponsiveTable<Map<String, dynamic>>(
                  rows: pageRows,
                  empty: const EmptyState(title: 'No matching accounts'),
                  cols: [
                    TableCol(head: 'Name', lead: true, cell: (u) => Text(u['name'] as String? ?? '')),
                    TableCol(head: 'Role', cell: (u) => StatusBadge(value: u['role'] as String? ?? '')),
                    TableCol(head: 'Sign-in ID', cell: (u) => SelectableText(u['loginId'] as String? ?? '')),
                    TableCol(head: 'Email', cell: (u) => Text(((u['email'] as String?) ?? '').isNotEmpty ? u['email'] as String : 'Not linked')),
                    TableCol(head: 'Linked', cell: (u) => Text(u['linked'] as String? ?? '—')),
                    TableCol(head: 'Status', cell: (u) => StatusBadge(value: u['active'] == true ? 'active' : 'suspended', labelOverride: u['active'] == true ? 'Active' : 'Disabled')),
                    TableCol(
                      head: 'Actions',
                      cell: (u) {
                        final active = u['active'] == true;
                        final isSelf = u['id'] == meId;
                        return Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: [
                            if (u['role'] == 'teacher')
                              OutlinedButton(onPressed: () => _editExtraAccess(u), child: const Text('Extra classes')),
                            if (!isSelf)
                              OutlinedButton(
                                style: active ? OutlinedButton.styleFrom(foregroundColor: KakshaColors.bad) : null,
                                onPressed: () => showConfirmDialog(
                                  context,
                                  title: active ? 'Deactivate account?' : 'Reactivate account?',
                                  message: active
                                      ? 'Deactivate ${u['name']}? They will immediately lose access to Kaksha ERP.'
                                      : 'Restore sign-in access for ${u['name']}?',
                                  confirmLabel: active ? 'Deactivate' : 'Reactivate',
                                  danger: active,
                                  onConfirm: () async {
                                    await widget.session.call('setUserActive', [u['id'], !active]);
                                    appToast.success(active ? 'Account deactivated' : 'Account reactivated');
                                    await _load();
                                  },
                                ),
                                child: Text(active ? 'Deactivate' : 'Reactivate'),
                              ),
                          ],
                        );
                      },
                    ),
                  ],
                ),
                if (totalPages > 1)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    decoration: const BoxDecoration(border: Border(top: BorderSide(color: KakshaColors.ruleSoft))),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        Text('Page ${currentPage + 1} of $totalPages', style: const TextStyle(fontSize: 13, color: KakshaColors.muted)),
                        const SizedBox(width: 12),
                        OutlinedButton(
                          onPressed: currentPage > 0 ? () => setState(() => _page = currentPage - 1) : null,
                          child: const Text('Previous'),
                        ),
                        const SizedBox(width: 8),
                        OutlinedButton(
                          onPressed: currentPage + 1 < totalPages ? () => setState(() => _page = currentPage + 1) : null,
                          child: const Text('Next'),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          PasswordResetsPanel(
            session: widget.session,
            intro: 'Reset forgotten passwords for active teachers and students (both in Firebase Auth and local records). Parents and users with verified emails can also use Forgot Password on the login screen.',
          ),
        ],
      ),
    );
  }
}

class AdminCalendarsScreen extends StatefulWidget {
  const AdminCalendarsScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminCalendarsScreen> createState() => _AdminCalendarsScreenState();
}

class _AdminCalendarsScreenState extends State<AdminCalendarsScreen> {
  List<Map<String, dynamic>> _teachers = [];
  List<Map<String, dynamic>> _events = [];
  String? _teacherEditor;
  String? _studentEditor;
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
      await widget.session.refresh();
      final res = await Future.wait([widget.session.call('reference'), widget.session.call('listEvents')]);
      final ref = Map<String, dynamic>.from(res[0] as Map);
      final editors = widget.session.me?.school?.calendarEditors ?? {};
      if (mounted) {
        setState(() {
          _teachers = ((ref['teachers'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
          _events = (res[1] as List<dynamic>).cast<Map<String, dynamic>>();
          _teacherEditor = editors['teacher'];
          _studentEditor = editors['student'];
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

  Future<void> _assignEditor(String cal, String tid) async {
    try {
      await widget.session.call('setCalendarEditor', [cal, tid]);
      appToast.success('${cal == 'teacher' ? 'Teacher' : 'Student'} calendar editor updated');
      await _load();
    } catch (e) {
      appToast.error(e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    return AsyncPanel<List<Map<String, dynamic>>>(
      loading: _loading,
      error: _error,
      data: _events,
      onRetry: _load,
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const PageHeader(
            title: 'School calendars',
            subtitle: 'Delegate calendar and timetable management to active faculty members and inspect scheduled events',
          ),
          PanelCard(
            title: 'Calendar editors',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const CalloutBanner(
                  tone: BadgeTone.info,
                  message: 'The Teacher calendar editor can update staff events, edit the school timetable, and help reset teacher/student passwords. The Student calendar editor manages student events.',
                ),
                const SizedBox(height: 14),
                Wrap(
                  spacing: 16,
                  runSpacing: 14,
                  children: [
                    CompactSelect(
                      width: 280,
                      fieldKey: ValueKey('te_$_teacherEditor'),
                      value: _teacherEditor ?? '',
                      labelText: 'Teacher calendar & timetable editor',
                      items: [
                        const DropdownMenuItem(value: '', child: Text('No teacher assigned')),
                        for (final t in _teachers) DropdownMenuItem(value: t['id'] as String, child: Text(t['name'] as String)),
                      ],
                      onChanged: (v) {
                        if (v != null) _assignEditor('teacher', v);
                      },
                    ),
                    CompactSelect(
                      width: 280,
                      fieldKey: ValueKey('se_$_studentEditor'),
                      value: _studentEditor ?? '',
                      labelText: 'Student calendar editor',
                      items: [
                        const DropdownMenuItem(value: '', child: Text('No teacher assigned')),
                        for (final t in _teachers) DropdownMenuItem(value: t['id'] as String, child: Text(t['name'] as String)),
                      ],
                      onChanged: (v) {
                        if (v != null) _assignEditor('student', v);
                      },
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          Builder(
            builder: (context) {
              // Merge identical (date, title, type) entries created across both Teacher & Student calendars (UI-12).
              final merged = <String, Map<String, dynamic>>{};
              for (final ev in _events) {
                final key = '${ev['date']}|${ev['title']}|${ev['type']}';
                final prev = merged[key];
                if (prev == null) {
                  merged[key] = {...ev, 'calendars': [ev['calendar'] as String? ?? 'teacher']};
                } else {
                  final cals = List<String>.from(prev['calendars'] as List);
                  final nextCal = ev['calendar'] as String? ?? 'teacher';
                  if (!cals.contains(nextCal)) cals.add(nextCal);
                  prev['calendars'] = cals;
                }
              }
              final displayEvents = merged.values.toList();
              return PanelCard(
                title: 'Scheduled events (${displayEvents.length})',
                flush: true,
                child: ResponsiveTable<Map<String, dynamic>>(
                  rows: displayEvents,
                  empty: const EmptyState(title: 'No calendar events yet'),
                  cols: [
                    TableCol(head: 'Date', cell: (e) => Text(Formatting.fmtDate(e['date'] as String?))),
                    TableCol(head: 'Title', lead: true, cell: (e) => Text(e['title'] as String? ?? '')),
                    TableCol(
                      head: 'Calendar',
                      cell: (e) {
                        final cals = List<String>.from((e['calendars'] as List<dynamic>?) ?? ['teacher']);
                        return cals.length > 1
                            ? const StatusBadge(value: 'info', labelOverride: 'Teacher & Student')
                            : StatusBadge(value: cals.first);
                      },
                    ),
                    TableCol(head: 'Type', cell: (e) => StatusBadge(value: e['type'] as String? ?? 'event')),
                    TableCol(head: 'Added by', cell: (e) => Text(e['createdBy'] as String? ?? '—')),
                  ],
                ),
              );
            },
          ),
        ],
      ),
    );
  }
}

class AdminSettingsScreen extends StatefulWidget {
  const AdminSettingsScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminSettingsScreen> createState() => _AdminSettingsScreenState();
}

class _AdminSettingsScreenState extends State<AdminSettingsScreen> {
  List<Map<String, dynamic>> _years = [];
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
      await widget.session.refresh();
      final ref = Map<String, dynamic>.from(await widget.session.call('reference') as Map);
      if (mounted) {
        setState(() {
          _years = ((ref['years'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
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

  Future<void> _editProfile() async {
    final s = widget.session.me?.school;
    if (s == null) return;
    await showFormDialog(
      context,
      title: 'School profile',
      initial: {
        'name': s.name,
        'logo': s.logo ?? '',
        'city': s.city,
        'address': s.address,
        'phone': s.phone,
        'email': s.email,
        'principal': s.principal,
      },
      fields: const [
        FormFieldSpec(name: 'name', label: 'School name', requiredField: true),
        FormFieldSpec(name: 'logo', label: 'School logo', type: FieldType.image, hint: 'Optional PNG, JPEG or WebP under 1 MB. This appears on student report cards.'),
        FormFieldSpec(name: 'principal', label: 'Principal name', requiredField: true),
        FormFieldSpec(name: 'city', label: 'City', requiredField: true),
        FormFieldSpec(name: 'address', label: 'Address', type: FieldType.textarea),
        FormFieldSpec(name: 'phone', label: 'Phone', type: FieldType.phone),
        FormFieldSpec(name: 'email', label: 'Office email', type: FieldType.email, requiredField: true),
      ],
      onSubmit: (v) async {
        await widget.session.call('updateSchoolProfile', [v]);
        appToast.success('School profile saved');
        await _load();
      },
    );
  }

  Future<void> _editAcademicSettings() async {
    final s = widget.session.me?.school;
    if (s == null) return;
    final st = s.settings;
    await showFormDialog(
      context,
      title: 'Regional, fee visibility & pass mark',
      initial: {
        'locale': s.locale,
        'currency': s.currency,
        'studentsCanSeeFees': s.studentsCanSeeFees,
        'passPercent': '${st['passPercent'] ?? 35}',
      },
      fields: [
        FormFieldSpec(
          name: 'locale',
          label: 'Date & number locale',
          type: FieldType.select,
          options: [for (final o in kLocaleOptions) FieldOption(value: o.value, label: o.label)],
        ),
        FormFieldSpec(
          name: 'currency',
          label: 'Currency',
          type: FieldType.select,
          options: [for (final o in kCurrencyOptions) FieldOption(value: o.value, label: o.label)],
        ),
        const FormFieldSpec(name: 'passPercent', label: 'Exam pass percentage', type: FieldType.number, requiredField: true),
        const FormFieldSpec(name: 'studentsCanSeeFees', label: 'Allow students to view fee invoices in family portal', type: FieldType.checkbox),
      ],
      onSubmit: (v) async {
        final payload = {
          'locale': v['locale'],
          'currency': v['currency'],
          'studentsCanSeeFees': v['studentsCanSeeFees'] == true,
          'passPercent': int.tryParse('${v['passPercent']}') ?? 35,
          'grading': st['grading'] ?? [
            {'grade': 'A+', 'min': 90},
            {'grade': 'A', 'min': 80},
            {'grade': 'B', 'min': 70},
            {'grade': 'C', 'min': 60},
            {'grade': 'D', 'min': 35},
            {'grade': 'E', 'min': 0},
          ],
          'periods': st['periods'] ?? [
            {'n': 1, 'start': '08:30', 'end': '09:15'},
            {'n': 2, 'start': '09:20', 'end': '10:05'},
          ],
          'workingDays': st['workingDays'] ?? [1, 2, 3, 4, 5],
        };
        await widget.session.call('updateSettings', [payload]);
        appToast.success('Academic and display settings updated');
        await _load();
      },
    );
  }

  Future<void> _addYear() async {
    await showFormDialog(
      context,
      title: 'Add academic year',
      initial: const {'name': '2027–28', 'start': '2027-04-01', 'end': '2028-03-31'},
      fields: [
        const FormFieldSpec(name: 'name', label: 'Academic year label', requiredField: true, maxLength: 32),
        const FormFieldSpec(name: 'start', label: 'Start date', type: FieldType.date, requiredField: true),
        FormFieldSpec(
          name: 'end',
          label: 'End date',
          type: FieldType.date,
          requiredField: true,
          validator: (v, all) {
            final start = (all['start'] ?? '').toString().trim();
            final end = (v ?? '').toString().trim();
            if (start.isNotEmpty && end.compareTo(start) <= 0) return 'End date must be after start date.';
            return null;
          },
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('saveYear', [v]);
        appToast.success('Academic year added');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.session.me?.school;
    return AsyncPanel<SchoolModel>(
      loading: _loading,
      error: _error,
      data: s,
      onRetry: _load,
      builder: (school) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'School settings',
            subtitle: '${school.name} (${school.code})',
            actions: [
              OutlinedButton(onPressed: _editProfile, child: const Text('Edit profile')),
              FilledButton(onPressed: _editAcademicSettings, child: const Text('Regional & pass settings')),
            ],
          ),
          PanelCard(
            title: 'School profile',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    SchoolLogo(logo: school.logo, size: 56),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        school.logo == null || school.logo!.isEmpty
                            ? 'No school logo uploaded yet. Use Edit profile to add one for report cards.'
                            : 'Shown with the school name on student report cards.',
                        style: const TextStyle(color: KakshaColors.muted, fontSize: 12.5),
                      ),
                    ),
                  ],
                ),
                const Divider(height: 24),
                DetailList(
                  items: [
                    ('School name', school.name),
                    ('Code', school.code),
                    ('Principal', school.principal.isNotEmpty ? school.principal : '—'),
                    ('City', school.city),
                    ('Address', school.address.isNotEmpty ? school.address : '—'),
                    ('Phone', school.phone.isNotEmpty ? school.phone : '—'),
                    ('Office email', school.email),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Academic & display defaults',
            child: DetailList(
              items: [
                ('Locale', school.locale),
                ('Currency', school.currency),
                ('Pass percentage', '${school.settings['passPercent'] ?? 35}%'),
                ('Students see fees', school.studentsCanSeeFees ? 'Allowed' : 'Parents only'),
              ],
            ),
          ),
          const SizedBox(height: 16),
          PanelCard(
            title: 'Academic years',
            actions: [OutlinedButton.icon(onPressed: _addYear, icon: const Icon(Icons.add, size: 16), label: const Text('Add year'))],
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: _years,
              empty: const EmptyState(title: 'No academic years configured'),
              cols: [
                TableCol(head: 'Year', lead: true, cell: (y) => Text(y['name'] as String? ?? '')),
                TableCol(head: 'Start', cell: (y) => Text(Formatting.fmtDate(y['start'] as String?))),
                TableCol(head: 'End', cell: (y) => Text(Formatting.fmtDate(y['end'] as String?))),
                TableCol(head: 'State', cell: (y) => y['current'] == true ? const StatusBadge(value: 'active', labelOverride: 'Current') : const Text('—')),
                TableCol(
                  head: '',
                  cell: (y) => y['current'] == true
                      ? const SizedBox.shrink()
                      : TextButton(
                          onPressed: () async {
                            await widget.session.call('setCurrentYear', [y['id']]);
                            appToast.success('${y['name']} set as current year');
                            await _load();
                          },
                          child: const Text('Set current'),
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

class AdminPlanScreen extends StatefulWidget {
  const AdminPlanScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminPlanScreen> createState() => _AdminPlanScreenState();
}

class _AdminPlanScreenState extends State<AdminPlanScreen> {
  bool _refreshing = false;
  int _lastPushSerial = 0;

  @override
  void initState() {
    super.initState();
    _lastPushSerial = widget.session.pushSerial;
    widget.session.addListener(_onSessionChange);
    _refresh();
  }

  @override
  void dispose() {
    widget.session.removeListener(_onSessionChange);
    super.dispose();
  }

  void _onSessionChange() {
    if (widget.session.pushSerial != _lastPushSerial) {
      _lastPushSerial = widget.session.pushSerial;
      _refresh();
    }
  }

  Future<void> _refresh() async {
    if (_refreshing) return;
    setState(() => _refreshing = true);
    try {
      await widget.session.refresh();
    } finally {
      if (mounted) setState(() => _refreshing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.session.me?.school;
    final sub = s?.subscription ?? {};
    final sup = widget.session.me?.support;
    final activeModules = kModules
        .where((m) => m.available && widget.session.hasModule(m.key))
        .toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(
          title: 'Plan & modules',
          subtitle: '${s?.name ?? ''} subscription and active modules',
          actions: [
            OutlinedButton.icon(
              onPressed: _refreshing ? null : _refresh,
              icon: const Icon(Icons.refresh, size: 16),
              label: Text(_refreshing ? 'Refreshing…' : 'Refresh'),
            ),
          ],
        ),
        PanelCard(
          title: 'Subscription',
          child: DetailList(
            items: [
              ('Plan', sub['plan'] as String? ?? 'Standard'),
              ('Status', sub['status'] as String? ?? 'active'),
              ('Renews on', Formatting.fmtDate(sub['renewsOn'] as String?)),
              ('Billing contact', (sub['billingContact'] as String?)?.isNotEmpty == true ? sub['billingContact'] as String : '—'),
            ],
          ),
        ),
        const SizedBox(height: 16),
        PanelCard(
          title: 'Active school modules (${activeModules.length})',
          flush: true,
          child: ResponsiveTable<ModuleInfo>(
            rows: activeModules,
            empty: const EmptyState(title: 'No additional modules enabled'),
            cols: [
              TableCol(head: 'Module', lead: true, cell: (m) => Text(m.name)),
              TableCol(head: 'Description', cell: (m) => Text(m.description)),
              TableCol(
                head: 'Status',
                cell: (_) => const StatusBadge(value: 'active', labelOverride: 'Active'),
              ),
            ],
          ),
        ),
        if (sup != null && (sup.email.isNotEmpty || sup.phone.isNotEmpty)) ...[
          const SizedBox(height: 16),
          PanelCard(
            title: 'Platform support',
            child: DetailList(
              items: [
                ('Email', sup.email),
                ('Phone', sup.phone),
                ('Hours', sup.hours),
                if (sup.helpNote.isNotEmpty) ('Note', sup.helpNote),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class AdminAuditScreen extends StatefulWidget {
  const AdminAuditScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<AdminAuditScreen> createState() => _AdminAuditScreenState();
}

class _AdminAuditScreenState extends State<AdminAuditScreen> {
  List<Map<String, dynamic>> _rows = [];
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
      final res = await widget.session.call('schoolAudit');
      if (mounted) {
        setState(() {
          _rows = (res as List<dynamic>).cast<Map<String, dynamic>>();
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
      data: _rows,
      onRetry: _load,
      builder: (rows) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PageHeader(
            title: 'School audit log',
            subtitle: '${rows.length} recorded administrative actions',
            actions: [OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh, size: 16), label: const Text('Refresh'))],
          ),
          PanelCard(
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: rows,
              empty: const EmptyState(title: 'No audit entries yet'),
              cols: [
                TableCol(head: 'When', cell: (r) => Text(Formatting.fmtDateTime(r['at'] as String?))),
                TableCol(head: 'Who', lead: true, cell: (r) => Text('${r['actorName'] ?? r['actor'] ?? 'Staff'} (${r['actorRole'] ?? ''})')),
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
