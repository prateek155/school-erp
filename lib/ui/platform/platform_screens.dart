import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../../domain/models.dart';
import '../core/widgets.dart';

const _subStatuses = [
  FieldOption(value: 'trial', label: 'Trial'),
  FieldOption(value: 'active', label: 'Active'),
  FieldOption(value: 'past_due', label: 'Payment overdue'),
  FieldOption(value: 'cancelled', label: 'Cancelled'),
];

class PlatformSchoolsScreen extends StatefulWidget {
  const PlatformSchoolsScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<PlatformSchoolsScreen> createState() => _PlatformSchoolsScreenState();
}

class _PlatformSchoolsScreenState extends State<PlatformSchoolsScreen> {
  List<Map<String, dynamic>>? _schools;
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
      final res = await widget.session.call('platformSchools') as List<dynamic>;
      if (!mounted) return;
      setState(() {
        _schools = res.cast<Map<String, dynamic>>();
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

  Future<void> _addSchool() async {
    final optionalModules = [
      for (final m in kModules)
        if (m.available && !m.requiredModule) FieldOption(value: m.key, label: m.name),
    ];
    await showFormDialog(
      context,
      title: 'Add school',
      intro: 'Creates a private school workspace with core records, selected active modules, and its first administrator account.',
      submitLabel: 'Create workspace',
      initial: {
        'name': '',
        'logo': '',
        'code': '',
        'city': '',
        'email': '',
        'adminName': '',
        'adminEmail': '',
        'plan': 'Starter',
        'status': 'trial',
        'renewsOn': Formatting.addDays(Formatting.todayIso(), 30),
        'modules': const ['attendance', 'timetable', 'exams', 'fees', 'homework', 'communication'],
      },
      fields: [
        const FormFieldSpec(name: 'name', label: 'School name', requiredField: true),
        const FormFieldSpec(name: 'logo', label: 'School logo', type: FieldType.image, hint: 'Optional PNG, JPEG or WebP under 1 MB. You can add or change it later.'),
        const FormFieldSpec(name: 'code', label: 'Short code', requiredField: true, hint: '2 to 6 letters or digits, e.g. GPS.'),
        const FormFieldSpec(name: 'city', label: 'City', requiredField: true),
        const FormFieldSpec(name: 'email', label: 'School office email', type: FieldType.email, requiredField: true, hint: 'Domain becomes the sign-in domain for teachers and students.'),
        const FormFieldSpec(name: 'adminName', label: 'First administrator’s name', requiredField: true),
        const FormFieldSpec(name: 'adminEmail', label: 'First administrator’s email', type: FieldType.email, requiredField: true),
        const FormFieldSpec(name: 'plan', label: 'Plan name', requiredField: true),
        const FormFieldSpec(name: 'status', label: 'Subscription status', type: FieldType.select, options: _subStatuses, requiredField: true),
        const FormFieldSpec(name: 'renewsOn', label: 'Renewal date', type: FieldType.date, requiredField: true),
        FormFieldSpec(name: 'modules', label: 'Active modules (Core records always included)', type: FieldType.multiCheck, options: optionalModules),
      ],
      onSubmit: (v) async {
        final created = await widget.session.call('createSchool', [v]) as Map<String, dynamic>;
        appToast.success('Created ${created['name']}. Admin ID: ${created['adminLoginId']} (initial password: ${created['temporaryPassword']})');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final availableCount = kModules.where((m) => m.available).length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(
          title: 'Schools',
          subtitle: 'Every school workspace on the platform. Each one has its own data, accounts, modules and subscription.',
          actions: [
            FilledButton.icon(
              onPressed: _addSchool,
              icon: const Icon(Icons.add, size: 18),
              label: const Text('Add school'),
            ),
          ],
        ),
        TextField(
          decoration: const InputDecoration(
            labelText: 'Find a school',
            hintText: 'Name, code or city',
            prefixIcon: Icon(Icons.search),
          ),
          onChanged: (v) => setState(() => _find = v),
        ),
        const SizedBox(height: 14),
        PanelCard(
          flush: true,
          child: AsyncPanel<List<Map<String, dynamic>>>(
            loading: _loading,
            error: _error,
            data: _schools,
            onRetry: _load,
            skeleton: const TableSkeleton(),
            builder: (rows) {
              final filtered = rows.where((r) => '${r['name']} ${r['code']} ${r['city']}'.toLowerCase().contains(_find.toLowerCase())).toList();
              return ResponsiveTable<Map<String, dynamic>>(
                rows: filtered,
                empty: const EmptyState(title: 'No schools match', subtitle: 'Check the spelling or clear the search.'),
                cols: [
                  TableCol(
                    head: 'School',
                    lead: true,
                    cell: (r) => InkWell(
                      onTap: () => context.go('/super-admin/schools/${r['id']}'),
                      child: Text(
                        r['name'] as String,
                        style: const TextStyle(color: KakshaColors.blue, fontWeight: FontWeight.w700, decoration: TextDecoration.underline),
                      ),
                    ),
                  ),
                  TableCol(head: 'Code', cell: (r) => Text(r['code'] as String)),
                  TableCol(head: 'City', cell: (r) => Text(r['city'] as String)),
                  TableCol(head: 'Workspace', cell: (r) => StatusBadge(value: r['status'] as String)),
                  TableCol(head: 'Plan', cell: (r) => Text((r['subscription'] as Map<String, dynamic>)['plan'] as String)),
                  TableCol(head: 'Subscription', cell: (r) => StatusBadge(value: (r['subscription'] as Map<String, dynamic>)['status'] as String)),
                  TableCol(head: 'Renews', cell: (r) => Text(Formatting.fmtDate((r['subscription'] as Map<String, dynamic>)['renewsOn'] as String?))),
                  TableCol(
                    head: 'Modules',
                    cell: (r) {
                      final mods = (r['modules'] as List<dynamic>).map((e) => e.toString()).toSet();
                      final on = kModules.where((m) => m.available && mods.contains(m.key)).length;
                      return Text('$on of $availableCount');
                    },
                  ),
                  TableCol(head: 'Students', numeric: true, cell: (r) => Text('${r['students'] ?? 0}')),
                ],
              );
            },
          ),
        ),
      ],
    );
  }
}

class PlatformSchoolDetailScreen extends StatefulWidget {
  const PlatformSchoolDetailScreen({super.key, required this.session, required this.schoolId});
  final SessionController session;
  final String schoolId;

  @override
  State<PlatformSchoolDetailScreen> createState() => _PlatformSchoolDetailScreenState();
}

class _PlatformSchoolDetailScreenState extends State<PlatformSchoolDetailScreen> {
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
      final res = await widget.session.call('platformSchool', [widget.schoolId]) as Map<String, dynamic>;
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
        final s = SchoolModel.fromJson(d['school'] as Map<String, dynamic>);
        final counts = d['counts'] as Map<String, dynamic>;
        final admins = (d['admins'] as List<dynamic>).cast<Map<String, dynamic>>();
        final audit = (d['audit'] as List<dynamic>).cast<Map<String, dynamic>>();
        final sub = s.subscription ?? {};

        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            PageHeader(
              backLabel: 'schools',
              onBack: () => context.go('/super-admin/schools'),
              title: '${s.name} (${s.status.toUpperCase()})',
              subtitle: '${s.code}, ${s.city}. Workspace created ${Formatting.fmtDate(s.createdAt)}.',
              actions: [
                FilledButton(
                  style: s.status == 'active' ? FilledButton.styleFrom(backgroundColor: KakshaColors.bad) : null,
                  onPressed: () => showConfirmDialog(
                    context,
                    title: s.status == 'active' ? 'Suspend ${s.name}?' : 'Reactivate ${s.name}?',
                    message: s.status == 'active'
                        ? 'All of this school’s accounts will be blocked until reactivated. No records are deleted.'
                        : 'This school’s accounts will be able to sign in again.',
                    confirmLabel: s.status == 'active' ? 'Suspend workspace' : 'Reactivate workspace',
                    danger: s.status == 'active',
                    onConfirm: () async {
                      await widget.session.call('setSchoolStatus', [s.id, s.status == 'active' ? 'suspended' : 'active']);
                      appToast.success(s.status == 'active' ? 'Workspace suspended' : 'Workspace reactivated');
                      await _load();
                    },
                  ),
                  child: Text(s.status == 'active' ? 'Suspend workspace' : 'Reactivate workspace'),
                ),
              ],
            ),
            if (s.status == 'suspended')
              const Padding(
                padding: EdgeInsets.only(bottom: 14),
                child: CalloutBanner(
                  tone: BadgeTone.bad,
                  title: 'This workspace is suspended',
                  message: 'Its accounts cannot sign in and no data operations are accepted. All records are kept.',
                ),
              ),
            FactGrid(items: [
              FactItem(label: 'Workspace', value: s.status == 'active' ? 'Available' : 'Suspended'),
              FactItem(label: 'Active accounts', value: '${counts['accounts']}'),
              FactItem(label: 'Enrolled students', value: '${counts['students']}'),
              FactItem(label: 'Teachers', value: '${counts['teachers']}'),
            ]),
            const SizedBox(height: 16),
            Wrap(
              spacing: 16,
              runSpacing: 16,
              children: [
                SizedBox(
                  width: 560,
                  child: PanelCard(
                    title: 'Subscription',
                    actions: [
                      OutlinedButton(
                        onPressed: () => showFormDialog(
                          context,
                          title: 'Change subscription',
                          initial: Map<String, dynamic>.from(sub),
                          fields: const [
                            FormFieldSpec(name: 'plan', label: 'Plan name', requiredField: true),
                            FormFieldSpec(name: 'status', label: 'Status', type: FieldType.select, options: _subStatuses, requiredField: true),
                            FormFieldSpec(name: 'renewsOn', label: 'Renewal date', type: FieldType.date, requiredField: true),
                            FormFieldSpec(name: 'billingContact', label: 'Billing contact email', type: FieldType.email),
                            FormFieldSpec(name: 'notes', label: 'Notes', type: FieldType.textarea),
                          ],
                          onSubmit: (v) async {
                            await widget.session.call('updateSubscription', [s.id, v]);
                            appToast.success('Subscription updated');
                            await _load();
                          },
                        ),
                        child: const Text('Change subscription'),
                      ),
                    ],
                    child: DetailList(items: [
                      ('Plan', (sub['plan'] ?? '').toString()),
                      ('Status', (sub['status'] ?? '').toString()),
                      ('Renewal date', Formatting.fmtDate(sub['renewsOn'] as String?)),
                      ('Billing contact', (sub['billingContact'] ?? '').toString()),
                      ('Notes', (sub['notes'] ?? '').toString()),
                    ]),
                  ),
                ),
                SizedBox(
                  width: 560,
                  child: PanelCard(
                    title: 'School details',
                    actions: [
                      OutlinedButton(
                        onPressed: () => showFormDialog(
                          context,
                          title: 'Edit school details',
                          initial: {'name': s.name, 'city': s.city, 'email': s.email, 'phone': s.phone, 'logo': s.logo ?? ''},
                          fields: const [
                            FormFieldSpec(name: 'name', label: 'School name', requiredField: true),
                            FormFieldSpec(name: 'logo', label: 'School logo', type: FieldType.image, hint: 'PNG, JPEG or WebP under 1 MB. Leave empty to remove the logo and use the default icon.'),
                            FormFieldSpec(name: 'city', label: 'City', requiredField: true),
                            FormFieldSpec(name: 'phone', label: 'Phone', type: FieldType.phone),
                            FormFieldSpec(name: 'email', label: 'Office email', type: FieldType.email, requiredField: true),
                          ],
                          onSubmit: (v) async {
                            await widget.session.call('updateSchoolByPlatform', [s.id, v]);
                            appToast.success('School details updated');
                            await _load();
                          },
                        ),
                        child: const Text('Edit details'),
                      ),
                    ],
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            SchoolLogo(logo: s.logo, size: 56),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                s.logo == null || s.logo!.isEmpty
                                    ? 'No logo uploaded yet. Use Edit details to add one.'
                                    : 'School logo shown beside the school name on report cards.',
                                style: const TextStyle(color: KakshaColors.muted, fontSize: 12.5),
                              ),
                            ),
                          ],
                        ),
                        const Divider(height: 24),
                        DetailList(items: [
                          ('Office email', s.email),
                          ('Phone', s.phone),
                          ('City', s.city),
                          ('Principal', s.principal),
                        ]),
                      ],
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            PanelCard(
              title: 'Modules',
              flush: true,
              child: Column(
                children: [
                  for (final m in kModules)
                    ListTile(
                      title: Row(
                        children: [
                          Text(m.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                          const SizedBox(width: 8),
                          if (!m.available) const StatusBadge(value: 'planned', labelOverride: 'Planned'),
                          if (m.requiredModule) const StatusBadge(value: 'info', toneOverride: BadgeTone.info, labelOverride: 'Always on'),
                        ],
                      ),
                      subtitle: Text(m.description, style: const TextStyle(fontSize: 12.5)),
                      trailing: !m.available
                          ? const Text('Planned', style: TextStyle(color: KakshaColors.muted, fontSize: 12))
                          : Switch(
                              value: m.requiredModule || s.modules.contains(m.key),
                              onChanged: m.requiredModule
                                  ? null
                                  : (val) async {
                                      try {
                                        await widget.session.call('setSchoolModule', [s.id, m.key, val]);
                                        appToast.success('${m.name} ${val ? 'enabled' : 'disabled'} for ${s.name}');
                                        await _load();
                                      } catch (e) {
                                        appToast.error(e.toString());
                                      }
                                    },
                            ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            PanelCard(
              title: 'Administrators',
              flush: true,
              actions: [
                FilledButton.icon(
                  onPressed: () => showFormDialog(
                    context,
                    title: 'Import administrator',
                    intro: 'Administrators start with 123456 and choose their own password on first sign-in.',
                    submitLabel: 'Create account',
                    initial: {'name': '', 'email': ''},
                    fields: const [
                      FormFieldSpec(name: 'name', label: 'Full name', requiredField: true),
                      FormFieldSpec(name: 'email', label: 'Work email', type: FieldType.email, requiredField: true),
                    ],
                    onSubmit: (v) async {
                      final r = await widget.session.call('platformCreateAdmin', [s.id, v]) as Map<String, dynamic>;
                      appToast.success('Administrator ${r['loginId']} created (temp password: ${r['temporaryPassword']})');
                      await _load();
                    },
                  ),
                  icon: const Icon(Icons.person_add_outlined, size: 16),
                  label: const Text('Import administrator'),
                ),
              ],
              child: Column(
                children: [
                  for (final a in admins)
                    ListTile(
                      title: Text(a['name'] as String, style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text('${a['loginId']} · ${a['email']}'),
                      trailing: OutlinedButton(
                        onPressed: a['active'] != true
                            ? null
                            : () => showConfirmDialog(
                                  context,
                                  title: 'Reset ${a['name']}’s password?',
                                  message: '${a['name']} (${a['loginId']}) will be signed out everywhere and reset to 123456.',
                                  confirmLabel: 'Reset password',
                                  onConfirm: () async {
                                    final r = await widget.session.call('platformResetAdminPassword', [a['id']]) as Map<String, dynamic>;
                                    appToast.success('Reset to ${r['temporaryPassword']} for ${r['loginId']}');
                                    await _load();
                                  },
                                ),
                        child: const Text('Reset password'),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            PanelCard(
              title: 'Recent platform changes',
              flush: true,
              child: audit.isEmpty
                  ? const EmptyState(title: 'No changes yet')
                  : Column(
                      children: [
                        for (final a in audit.take(8))
                          ListTile(
                            title: Text('${a['action']} by ${a['actor']}', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5)),
                            subtitle: Text('${Formatting.fmtDateTime(a['at'] as String)} · ${a['detail']}', style: const TextStyle(fontSize: 12.5)),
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

class PlatformSupportScreen extends StatefulWidget {
  const PlatformSupportScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<PlatformSupportScreen> createState() => _PlatformSupportScreenState();
}

class _PlatformSupportScreenState extends State<PlatformSupportScreen> {
  List<Map<String, dynamic>> _schools = [];
  List<Map<String, dynamic>> _history = [];
  bool _sending = false;
  String _audience = 'admins';
  String _schoolId = '';
  final _titleCtrl = TextEditingController();
  final _bodyCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  Future<void> _loadData() async {
    try {
      final res = await Future.wait([
        widget.session.call('platformSchools'),
        widget.session.call('platformBroadcasts'),
      ]);
      if (mounted) {
        setState(() {
          _schools = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
          _history = (res[1] as List<dynamic>).cast<Map<String, dynamic>>();
        });
      }
    } catch (_) {}
  }

  @override
  void dispose() {
    _titleCtrl.dispose();
    _bodyCtrl.dispose();
    super.dispose();
  }

  Future<void> _sendBroadcast() async {
    final title = _titleCtrl.text.trim();
    final body = _bodyCtrl.text.trim();
    if (title.isEmpty || body.isEmpty) {
      appToast.warning('Enter both notification title and message.');
      return;
    }
    setState(() => _sending = true);
    try {
      final res = Map<String, dynamic>.from(await widget.session.call('platformBroadcastFcm', [
        {'title': title, 'body': body, 'audience': _audience, 'schoolId': _schoolId}
      ]) as Map);
      _titleCtrl.clear();
      _bodyCtrl.clear();
      await _loadData();
      appToast.success(
        'Delivered in-app to ${res['targetedUsers'] ?? 0} account(s) & queued to ${res['activeDevices'] ?? 0} FCM device(s)',
      );
    } catch (e) {
      appToast.error(e.toString());
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.session.me!.support;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(
          title: 'Support & broadcasts',
          subtitle: 'Manage platform support contacts and push real-time FCM notifications across schools.',
          actions: [
            FilledButton.icon(
              icon: const Icon(Icons.edit_outlined, size: 16),
              onPressed: () => showFormDialog(
                context,
                title: 'Edit support details',
                initial: {'email': s.email, 'phone': s.phone, 'hours': s.hours, 'helpNote': s.helpNote},
                fields: const [
                  FormFieldSpec(name: 'email', label: 'Support email', type: FieldType.email, requiredField: true),
                  FormFieldSpec(name: 'phone', label: 'Support phone', type: FieldType.phone, requiredField: true),
                  FormFieldSpec(name: 'hours', label: 'Support hours', requiredField: true),
                  FormFieldSpec(name: 'helpNote', label: 'Note for schools', type: FieldType.textarea),
                ],
                onSubmit: (v) async {
                  await widget.session.call('updateSupport', [v]);
                  await widget.session.refresh();
                  appToast.success('Support details updated');
                },
              ),
              label: const Text('Edit support details'),
            ),
          ],
        ),
        PanelCard(
          title: 'Platform support contact',
          child: DetailList(items: [
            ('Email', s.email),
            ('Phone', s.phone),
            ('Hours', s.hours),
            ('Note for schools', s.helpNote),
          ]),
        ),
        const SizedBox(height: 16),
        PanelCard(
          title: 'Platform FCM broadcast',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const CalloutBanner(
                tone: BadgeTone.info,
                message: 'Send instant push alerts via Firebase Cloud Messaging to registered Web & Android devices.',
              ),
              const SizedBox(height: 14),
              Wrap(
                spacing: 12,
                runSpacing: 12,
                children: [
                  CompactSelect(
                    width: 260,
                    value: _audience,
                    labelText: 'Audience',
                    items: const [
                      DropdownMenuItem(value: 'admins', child: Text('School Admins')),
                      DropdownMenuItem(value: 'staff', child: Text('All Staff (Admins & Faculty)')),
                      DropdownMenuItem(value: 'families', child: Text('All Students & Parents')),
                      DropdownMenuItem(value: 'all', child: Text('Every School Account')),
                    ],
                    onChanged: (v) => setState(() => _audience = v ?? 'admins'),
                  ),
                  CompactSelect(
                    width: 260,
                    value: _schoolId,
                    labelText: 'School filter',
                    items: [
                      const DropdownMenuItem(value: '', child: Text('All schools')),
                      for (final sc in _schools)
                        DropdownMenuItem(value: sc['id'] as String, child: Text('${sc['name']} (${sc['code']})')),
                    ],
                    onChanged: (v) => setState(() => _schoolId = v ?? ''),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              TextField(controller: _titleCtrl, decoration: const InputDecoration(labelText: 'Notification title', hintText: 'e.g. Scheduled maintenance notice')),
              const SizedBox(height: 12),
              TextField(controller: _bodyCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'Notification message')),
              const SizedBox(height: 14),
              Align(
                alignment: Alignment.centerLeft,
                child: FilledButton.icon(
                  onPressed: _sending ? null : _sendBroadcast,
                  icon: const Icon(Icons.send_rounded, size: 16),
                  label: Text(_sending ? 'Sending…' : 'Send broadcast alert'),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        PanelCard(
          title: 'Sent broadcast history (${_history.length})',
          actions: [OutlinedButton(onPressed: _loadData, child: const Text('Refresh'))],
          flush: true,
          child: ResponsiveTable<Map<String, dynamic>>(
            rows: _history,
            empty: const EmptyState(title: 'No broadcasts sent yet'),
            cols: [
              TableCol(head: 'Title', lead: true, cell: (b) => Text(b['title'] as String? ?? '')),
              TableCol(head: 'Audience', cell: (b) => StatusBadge(value: b['audience'] as String? ?? 'admins')),
              TableCol(head: 'School', cell: (b) => Text(b['schoolName'] as String? ?? 'All schools')),
              TableCol(head: 'Sent', cell: (b) => Text(Formatting.fmtDateTime(b['createdAt'] as String?))),
              TableCol(head: 'Message', cell: (b) => Text(b['body'] as String? ?? '')),
            ],
          ),
        ),
      ],
    );
  }
}

class PlatformAuditScreen extends StatefulWidget {
  const PlatformAuditScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<PlatformAuditScreen> createState() => _PlatformAuditScreenState();
}

class _PlatformAuditScreenState extends State<PlatformAuditScreen> {
  List<Map<String, dynamic>>? _rows;
  List<Map<String, dynamic>> _schools = [];
  String _scope = 'all';
  String _schoolId = '';
  String _query = '';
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
      final res = await Future.wait([
        widget.session.call('platformAudit', [
          {'scope': _scope, 'schoolId': _schoolId, 'query': _query}
        ]),
        widget.session.call('platformSchools'),
      ]);
      if (!mounted) return;
      setState(() {
        _rows = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
        _schools = (res[1] as List<dynamic>).cast<Map<String, dynamic>>();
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
    final visible = (_rows ?? []).where((r) {
      if (_scope != 'all' && r['scope'] != _scope) return false;
      if (_schoolId.isNotEmpty && r['schoolId'] != _schoolId) return false;
      if (_query.isNotEmpty) {
        final q = _query.toLowerCase();
        final hay = '${r['actor'] ?? ''} ${r['actorRole'] ?? ''} ${r['action'] ?? ''} ${r['detail'] ?? ''} ${r['schoolName'] ?? ''}'.toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(
          title: 'Global audit logs',
          subtitle: 'Complete audit history across Platform Owner controls and every school workspace.',
          actions: [
            OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh, size: 16), label: const Text('Refresh')),
            if (visible.isNotEmpty)
              OutlinedButton.icon(
                onPressed: () => showCsvExportDialog(context, filename: 'kaksha-global-audit-${Formatting.todayIso()}.csv', rows: visible),
                icon: const Icon(Icons.download_outlined, size: 16),
                label: const Text('Export CSV'),
              ),
          ],
        ),
        PanelCard(
          child: Wrap(
            spacing: 12,
            runSpacing: 12,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              SizedBox(
                width: 240,
                child: TextField(
                  decoration: const InputDecoration(hintText: 'Search actor, action, detail…', prefixIcon: Icon(Icons.search, size: 18)),
                  onChanged: (v) => setState(() => _query = v),
                ),
              ),
              CompactSelect(
                width: 200,
                value: _scope,
                labelText: 'Log scope',
                items: const [
                  DropdownMenuItem(value: 'all', child: Text('All software logs')),
                  DropdownMenuItem(value: 'platform', child: Text('Platform only')),
                  DropdownMenuItem(value: 'school', child: Text('Schools only')),
                ],
                onChanged: (v) => setState(() => _scope = v ?? 'all'),
              ),
              CompactSelect(
                width: 240,
                value: _schoolId,
                labelText: 'School',
                items: [
                  const DropdownMenuItem(value: '', child: Text('All schools + Platform')),
                  for (final s in _schools)
                    DropdownMenuItem(value: s['id'] as String, child: Text('${s['name']} (${s['code']})')),
                ],
                onChanged: (v) => setState(() => _schoolId = v ?? ''),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        PanelCard(
          title: 'Log events (${visible.length})',
          flush: true,
          child: AsyncPanel<List<Map<String, dynamic>>>(
            loading: _loading,
            error: _error,
            data: _rows,
            onRetry: _load,
            builder: (_) => ResponsiveTable<Map<String, dynamic>>(
              rows: visible,
              empty: const EmptyState(title: 'No audit logs match these filters'),
              cols: [
                TableCol(head: 'When', cell: (r) => Text(Formatting.fmtDateTime(r['at'] as String?))),
                TableCol(
                  head: 'Scope',
                  cell: (r) => StatusBadge(
                    value: r['scope'] == 'platform' ? 'info' : 'active',
                    toneOverride: r['scope'] == 'platform' ? BadgeTone.info : BadgeTone.quiet,
                    labelOverride: r['scope'] == 'platform' ? 'Platform' : 'School',
                  ),
                ),
                TableCol(head: 'School', cell: (r) => Text(r['schoolName'] as String? ?? 'Platform')),
                TableCol(head: 'Action', lead: true, cell: (r) => Text(r['action'] as String? ?? '')),
                TableCol(head: 'Details', cell: (r) => Text(r['detail'] as String? ?? '')),
                TableCol(head: 'By', cell: (r) => Text('${r['actor'] ?? ''} (${r['actorRole'] ?? ''})')),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
