import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../../domain/models.dart';
import '../core/widgets.dart';

class PlatformDashboardScreen extends StatefulWidget {
  const PlatformDashboardScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<PlatformDashboardScreen> createState() => _PlatformDashboardScreenState();
}

class _PlatformDashboardScreenState extends State<PlatformDashboardScreen> {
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
      final res = Map<String, dynamic>.from(await widget.session.call('platformDashboard') as Map);
      if (mounted) {
        setState(() {
          _data = res;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    final schools = (d?['schools'] as Map<String, dynamic>?) ?? {};
    final users = (d?['users'] as Map<String, dynamic>?) ?? {};
    final byRole = (users['byRole'] as Map<String, dynamic>?) ?? {};
    final modules = ((d?['moduleUsage'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final attention = ((d?['attentionSchools'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();
    final logs = ((d?['recentLogs'] as List<dynamic>?) ?? []).cast<Map<String, dynamic>>();

    return AsyncPanel<Map<String, dynamic>>(
      loading: _loading,
      error: _error,
      data: d,
      onRetry: _load,
      skeleton: const DashboardSkeleton(),
      builder: (_) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.all(24),
            margin: const EdgeInsets.only(bottom: 18),
            decoration: BoxDecoration(
              gradient: KakshaColors.heroGradient,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Wrap(
              spacing: 16,
              runSpacing: 16,
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'PLATFORM CONTROL CENTER',
                      style: TextStyle(color: Color(0xFF93C5FD), fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 1),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Welcome back, ${widget.session.me?.user.name ?? 'Platform Owner'}',
                      style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${schools['total'] ?? 0} school workspaces · ${users['total'] ?? 0} accounts · ${d?['fcmDevices'] ?? 0} FCM devices active',
                      style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 14),
                    ),
                  ],
                ),
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: [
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
                      style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: KakshaColors.ink),
                      onPressed: () => context.go('/super-admin/users'),
                      icon: const Icon(Icons.manage_accounts_outlined, size: 17),
                      label: const Text('Manage All Users'),
                    ),
                  ],
                ),
              ],
            ),
          ),
          FactGrid(
            items: [
              FactItem(
                label: 'Schools',
                value: '${schools['total'] ?? 0}',
                note: '${schools['active'] ?? 0} active · ${schools['suspended'] ?? 0} suspended',
                onTap: () => context.go('/super-admin/schools'),
              ),
              FactItem(
                label: 'Total accounts',
                value: '${users['total'] ?? 0}',
                note: '${users['suspended'] ?? 0} suspended by owner',
                onTap: () => context.go('/super-admin/users'),
              ),
              FactItem(
                label: 'Enrolled students',
                value: '${d?['enrolledStudents'] ?? 0}',
                note: '${d?['activeTeachers'] ?? 0} active faculty',
              ),
              FactItem(
                label: 'FCM push devices',
                value: '${d?['fcmDevices'] ?? 0}',
                note: 'Web & Android tokens',
                onTap: () => context.go('/super-admin/support'),
              ),
              FactItem(
                label: 'Audit trail events',
                value: '${d?['totalAuditLogs'] ?? 0}',
                note: 'Platform + all schools',
                onTap: () => context.go('/super-admin/audit'),
              ),
            ],
          ),
          const SizedBox(height: 16),
          LayoutBuilder(
            builder: (context, constraints) {
              final twoCol = constraints.maxWidth >= 820;
              final rolesCard = PanelCard(
                title: 'Accounts breakdown by role',
                actions: [OutlinedButton(onPressed: () => context.go('/super-admin/users'), child: const Text('All users'))],
                child: DetailList(
                  items: [
                    ('Super Admins (Platform Owner)', '${byRole['platform'] ?? 0}'),
                    ('School Administrators', '${byRole['admin'] ?? 0}'),
                    ('Faculty / Teachers', '${byRole['teacher'] ?? 0}'),
                    ('Parents / Guardians', '${byRole['parent'] ?? 0}'),
                    ('Students', '${byRole['student'] ?? 0}'),
                    ('Suspended user accounts', '${users['suspended'] ?? 0}'),
                  ],
                ),
              );

              final modulesCard = PanelCard(
                title: 'Module adoption across schools',
                actions: [OutlinedButton(onPressed: () => context.go('/super-admin/modules'), child: const Text('Module matrix'))],
                child: Column(
                  children: [
                    for (final m in modules)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 5),
                        child: Row(
                          children: [
                            Expanded(child: Text(m['name'] as String? ?? '', style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600))),
                            StatusBadge(
                              value: 'info',
                              toneOverride: BadgeTone.info,
                              labelOverride: '${m['enabledSchools'] ?? 0} school(s)',
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
              );

              if (twoCol) {
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(child: rolesCard),
                    const SizedBox(width: 16),
                    Expanded(child: modulesCard),
                  ],
                );
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [rolesCard, const SizedBox(height: 16), modulesCard],
              );
            },
          ),
          if (attention.isNotEmpty) ...[
            const SizedBox(height: 16),
            PanelCard(
              title: 'Subscriptions needing attention (Trial / Past due)',
              actions: [OutlinedButton(onPressed: () => context.go('/super-admin/billing'), child: const Text('Subscriptions'))],
              flush: true,
              child: ResponsiveTable<Map<String, dynamic>>(
                rows: attention,
                empty: const SizedBox.shrink(),
                cols: [
                  TableCol(
                    head: 'School',
                    lead: true,
                    cell: (s) => InkWell(
                      onTap: () => context.go('/super-admin/schools/${s['id']}'),
                      child: Text('${s['name']} (${s['code']})', style: const TextStyle(color: KakshaColors.blue, fontWeight: FontWeight.w700)),
                    ),
                  ),
                  TableCol(head: 'Plan', cell: (s) => Text(s['plan'] as String? ?? '')),
                  TableCol(head: 'Status', cell: (s) => StatusBadge(value: s['status'] as String? ?? 'trial')),
                  TableCol(head: 'Renews on', cell: (s) => Text(Formatting.fmtDate(s['renewsOn'] as String?))),
                ],
              ),
            ),
          ],
          const SizedBox(height: 16),
          PanelCard(
            title: 'Recent software activity (Global)',
            actions: [OutlinedButton(onPressed: () => context.go('/super-admin/audit'), child: const Text('All audit logs'))],
            flush: true,
            child: ResponsiveTable<Map<String, dynamic>>(
              rows: logs,
              empty: const EmptyState(title: 'No logs recorded yet'),
              cols: [
                TableCol(head: 'When', cell: (r) => Text(Formatting.fmtDateTime(r['at'] as String?))),
                TableCol(head: 'School', cell: (r) => Text(r['schoolName'] as String? ?? 'Platform')),
                TableCol(head: 'Action', lead: true, cell: (r) => Text(r['action'] as String? ?? '')),
                TableCol(head: 'Detail', cell: (r) => Text(r['detail'] as String? ?? '')),
                TableCol(head: 'Actor', cell: (r) => Text('${r['actor'] ?? ''} (${r['actorRole'] ?? ''})')),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class PlatformUsersScreen extends StatefulWidget {
  const PlatformUsersScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<PlatformUsersScreen> createState() => _PlatformUsersScreenState();
}

class _PlatformUsersScreenState extends State<PlatformUsersScreen> {
  List<Map<String, dynamic>>? _users;
  List<Map<String, dynamic>> _schools = [];
  String _search = '';
  String _schoolId = '';
  String _role = '';
  String _status = '';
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
        widget.session.call('platformUsers'),
        widget.session.call('platformSchools'),
      ]);
      if (mounted) {
        setState(() {
          _users = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
          _schools = (res[1] as List<dynamic>).cast<Map<String, dynamic>>();
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  Future<void> _suspendUser(Map<String, dynamic> u) async {
    await showFormDialog(
      context,
      title: 'Suspend account · ${u['name']}',
      intro:
          '${u['loginId']} (${u['email']}) will be immediately signed out and blocked from logging in. This exact reason will be displayed to the user whenever they try to log in until you resume the account.',
      submitLabel: 'Suspend user',
      initial: const {'reason': ''},
      fields: const [
        FormFieldSpec(
          name: 'reason',
          label: 'Suspension reason (shown to user on login)',
          type: FieldType.textarea,
          requiredField: true,
          placeholder: 'e.g. Policy violation or pending identity verification',
        ),
      ],
      onSubmit: (v) async {
        await widget.session.call('platformSetUserSuspension', [u['id'], true, v['reason']]);
        appToast.warning('${u['name']} suspended');
        await _load();
      },
    );
  }

  Future<void> _resumeUser(Map<String, dynamic> u) async {
    await showConfirmDialog(
      context,
      title: 'Resume account · ${u['name']}?',
      message: 'Previous reason: "${u['suspendedReason'] ?? 'Deactivated'}"\n\nResuming will restore sign-in access across both Firebase Auth and PostgreSQL.',
      confirmLabel: 'Resume account',
      onConfirm: () async {
        await widget.session.call('platformSetUserSuspension', [u['id'], false]);
        appToast.success('${u['name']} resumed cleanly');
        await _load();
      },
    );
  }

  void _viewDetails(Map<String, dynamic> u) {
    final suspended = u['active'] != true;
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('${u['name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
        content: SizedBox(
          width: 480,
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (suspended)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 14),
                    child: CalloutBanner(
                      tone: BadgeTone.bad,
                      title: 'Account suspended',
                      message: (u['suspendedReason'] as String?)?.isNotEmpty == true
                          ? 'Reason: ${u['suspendedReason']}\nBy: ${u['suspendedBy'] ?? 'Platform'} · ${Formatting.fmtDateTime(u['suspendedAt'] as String?)}'
                          : 'Account is currently inactive.',
                    ),
                  ),
                DetailList(
                  items: [
                    ('Login ID', u['loginId'] as String? ?? ''),
                    ('Email', u['email'] as String? ?? ''),
                    ('Role', u['role'] as String? ?? ''),
                    ('Workspace', '${u['schoolName']} (${u['schoolCode']})'),
                    ('Linked record', u['linked'] as String? ?? '—'),
                    ('Firebase synced', u['firebaseSynced'] == true ? 'Yes' : 'Not yet'),
                    ('Password status', u['mustChangePassword'] == true ? 'Must change on next sign-in' : 'Set by user'),
                  ],
                ),
              ],
            ),
          ),
        ),
        actions: [
          OutlinedButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
          if (u['id'] != widget.session.me?.user.id)
            FilledButton(
              style: !suspended ? FilledButton.styleFrom(backgroundColor: KakshaColors.bad) : null,
              onPressed: () {
                Navigator.of(ctx).pop();
                if (suspended) {
                  _resumeUser(u);
                } else {
                  _suspendUser(u);
                }
              },
              child: Text(suspended ? 'Resume user' : 'Suspend user'),
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final meId = widget.session.me?.user.id;
    final rows = (_users ?? []).where((u) {
      if (_schoolId.isNotEmpty) {
        if (_schoolId == 'platform' && u['schoolId'] != null) return false;
        if (_schoolId != 'platform' && u['schoolId'] != _schoolId) return false;
      }
      if (_role.isNotEmpty && u['role'] != _role) return false;
      if (_status == 'active' && u['active'] != true) return false;
      if (_status == 'suspended' && u['active'] == true) return false;
      if (_search.isNotEmpty) {
        final q = _search.toLowerCase();
        final hay = '${u['name']} ${u['loginId']} ${u['email']} ${u['schoolName']} ${u['linked']} ${u['suspendedReason'] ?? ''}'.toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(
          title: 'All users & moderation',
          subtitle: 'Inspect every user record across all schools, suspend accounts with a mandatory reason, or resume access.',
          actions: [
            OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh, size: 16), label: const Text('Refresh')),
          ],
        ),
        PanelCard(
          child: Wrap(
            spacing: 12,
            runSpacing: 12,
            children: [
              SizedBox(
                width: 240,
                child: TextField(
                  decoration: const InputDecoration(hintText: 'Search name, ID, email, reason…', prefixIcon: Icon(Icons.search, size: 18)),
                  onChanged: (v) => setState(() => _search = v),
                ),
              ),
              CompactSelect(
                width: 220,
                value: _schoolId,
                labelText: 'School / Workspace',
                items: [
                  const DropdownMenuItem(value: '', child: Text('All workspaces')),
                  const DropdownMenuItem(value: 'platform', child: Text('Platform Owners')),
                  for (final s in _schools)
                    DropdownMenuItem(value: s['id'] as String, child: Text('${s['name']} (${s['code']})')),
                ],
                onChanged: (v) => setState(() => _schoolId = v ?? ''),
              ),
              CompactSelect(
                width: 170,
                value: _role,
                labelText: 'Role',
                items: const [
                  DropdownMenuItem(value: '', child: Text('All roles')),
                  DropdownMenuItem(value: 'platform', child: Text('Super Admin')),
                  DropdownMenuItem(value: 'admin', child: Text('School Admin')),
                  DropdownMenuItem(value: 'teacher', child: Text('Faculty')),
                  DropdownMenuItem(value: 'parent', child: Text('Parent')),
                  DropdownMenuItem(value: 'student', child: Text('Student')),
                ],
                onChanged: (v) => setState(() => _role = v ?? ''),
              ),
              CompactSelect(
                width: 190,
                value: _status,
                labelText: 'Status',
                items: const [
                  DropdownMenuItem(value: '', child: Text('All statuses')),
                  DropdownMenuItem(value: 'active', child: Text('Active')),
                  DropdownMenuItem(value: 'suspended', child: Text('Suspended / Inactive')),
                ],
                onChanged: (v) => setState(() => _status = v ?? ''),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        PanelCard(
          title: 'Directory (${rows.length})',
          flush: true,
          child: AsyncPanel<List<Map<String, dynamic>>>(
            loading: _loading,
            error: _error,
            data: _users,
            onRetry: _load,
            builder: (_) => ResponsiveTable<Map<String, dynamic>>(
              rows: rows,
              empty: const EmptyState(title: 'No users match your filters'),
              cols: [
                TableCol(
                  head: 'User',
                  lead: true,
                  cell: (u) => InkWell(
                    onTap: () => _viewDetails(u),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(u['name'] as String? ?? '', style: const TextStyle(color: KakshaColors.blue, fontWeight: FontWeight.w700)),
                        Text('${u['loginId']} · ${u['email']}', style: const TextStyle(fontSize: 12, color: KakshaColors.muted)),
                      ],
                    ),
                  ),
                ),
                TableCol(head: 'Role', cell: (u) => StatusBadge(value: u['role'] as String? ?? '')),
                TableCol(head: 'School / Record', cell: (u) => Text('${u['schoolName']}\n${u['linked'] ?? ''}', style: const TextStyle(fontSize: 12.5))),
                TableCol(
                  head: 'Status',
                  cell: (u) {
                    final active = u['active'] == true;
                    final reason = u['suspendedReason'] as String?;
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        StatusBadge(value: active ? 'active' : 'suspended', labelOverride: active ? 'Active' : (reason != null ? 'Suspended' : 'Inactive')),
                        if (!active && reason != null && reason.isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(reason, style: const TextStyle(color: KakshaColors.bad, fontSize: 11.5)),
                          ),
                      ],
                    );
                  },
                ),
                TableCol(
                  head: 'Actions',
                  cell: (u) {
                    final active = u['active'] == true;
                    final isSelf = u['id'] == meId;
                    return Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        OutlinedButton(onPressed: () => _viewDetails(u), child: const Text('Record')),
                        if (!isSelf)
                          active
                              ? FilledButton(
                                  style: FilledButton.styleFrom(backgroundColor: KakshaColors.bad),
                                  onPressed: () => _suspendUser(u),
                                  child: const Text('Suspend'),
                                )
                              : FilledButton(
                                  onPressed: () => _resumeUser(u),
                                  child: const Text('Resume'),
                                ),
                      ],
                    );
                  },
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class PlatformModulesScreen extends StatefulWidget {
  const PlatformModulesScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<PlatformModulesScreen> createState() => _PlatformModulesScreenState();
}

class _PlatformModulesScreenState extends State<PlatformModulesScreen> {
  List<Map<String, dynamic>>? _schools;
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
      final res = (await widget.session.call('platformSchools') as List<dynamic>).cast<Map<String, dynamic>>();
      if (mounted) {
        setState(() {
          _schools = res;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final available = kModules.where((m) => m.available && !m.requiredModule).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(
          title: 'Global module matrix',
          subtitle: 'Enable or disable optional ERP modules per school directly from one matrix.',
          actions: [OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh, size: 16), label: const Text('Refresh'))],
        ),
        AsyncPanel<List<Map<String, dynamic>>>(
          loading: _loading,
          error: _error,
          data: _schools,
          onRetry: _load,
          builder: (schools) => schools.isEmpty
              ? const EmptyState(title: 'No schools yet', subtitle: 'Create a school first to configure its modules.')
              : Column(
                  children: [
                    for (final s in schools)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: PanelCard(
                          title: '${s['name']} (${s['code']})',
                          actions: [
                            StatusBadge(value: s['status'] as String? ?? 'active'),
                            TextButton(onPressed: () => context.go('/super-admin/schools/${s['id']}'), child: const Text('Open school')),
                          ],
                          child: Wrap(
                            spacing: 10,
                            runSpacing: 10,
                            children: [
                              for (final m in available)
                                FilterChip(
                                  label: Text(m.name),
                                  selected: ((s['modules'] as List<dynamic>?) ?? []).contains(m.key),
                                  onSelected: (next) async {
                                    try {
                                      await widget.session.call('setSchoolModule', [s['id'], m.key, next]);
                                      appToast.success('${m.name} ${next ? 'enabled' : 'disabled'} for ${s['code']}');
                                      await _load();
                                    } catch (e) {
                                      appToast.error(e.toString());
                                    }
                                  },
                                ),
                            ],
                          ),
                        ),
                      ),
                  ],
                ),
        ),
      ],
    );
  }
}

class PlatformBillingScreen extends StatefulWidget {
  const PlatformBillingScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<PlatformBillingScreen> createState() => _PlatformBillingScreenState();
}

class _PlatformBillingScreenState extends State<PlatformBillingScreen> {
  List<Map<String, dynamic>>? _schools;
  String _statusFilter = '';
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
      final res = (await widget.session.call('platformSchools') as List<dynamic>).cast<Map<String, dynamic>>();
      if (mounted) {
        setState(() {
          _schools = res;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  Future<void> _editSub(Map<String, dynamic> s) async {
    final sub = (s['subscription'] as Map<String, dynamic>?) ?? {};
    await showFormDialog(
      context,
      title: 'Edit subscription · ${s['name']}',
      initial: {
        'plan': sub['plan'] ?? 'Starter',
        'status': sub['status'] ?? 'trial',
        'renewsOn': sub['renewsOn'] ?? Formatting.addDays(Formatting.todayIso(), 30),
        'billingContact': sub['billingContact'] ?? '',
        'notes': sub['notes'] ?? '',
      },
      fields: const [
        FormFieldSpec(name: 'plan', label: 'Plan name', requiredField: true),
        FormFieldSpec(
          name: 'status',
          label: 'Subscription status',
          type: FieldType.select,
          requiredField: true,
          options: [
            FieldOption(value: 'trial', label: 'Trial'),
            FieldOption(value: 'active', label: 'Active'),
            FieldOption(value: 'past_due', label: 'Payment overdue'),
            FieldOption(value: 'cancelled', label: 'Cancelled'),
          ],
        ),
        FormFieldSpec(name: 'renewsOn', label: 'Renewal date', type: FieldType.date, requiredField: true),
        FormFieldSpec(name: 'billingContact', label: 'Billing email', type: FieldType.email),
        FormFieldSpec(name: 'notes', label: 'Billing notes', type: FieldType.textarea),
      ],
      onSubmit: (v) async {
        await widget.session.call('updateSubscription', [s['id'], v]);
        appToast.success('Subscription updated');
        await _load();
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final list = (_schools ?? []).where((s) {
      final st = ((s['subscription'] as Map<String, dynamic>?)?['status'] as String?) ?? '';
      return _statusFilter.isEmpty || st == _statusFilter;
    }).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PageHeader(
          title: 'Subscriptions & billing',
          subtitle: 'Manage plans, renewal dates, trial statuses and overdue schools across the platform.',
          actions: [
            CompactSelect(
              width: 200,
              value: _statusFilter,
              items: const [
                DropdownMenuItem(value: '', child: Text('All statuses')),
                DropdownMenuItem(value: 'active', child: Text('Active')),
                DropdownMenuItem(value: 'trial', child: Text('Trial')),
                DropdownMenuItem(value: 'past_due', child: Text('Payment overdue')),
                DropdownMenuItem(value: 'cancelled', child: Text('Cancelled')),
              ],
              onChanged: (v) => setState(() => _statusFilter = v ?? ''),
            ),
          ],
        ),
        PanelCard(
          flush: true,
          child: AsyncPanel<List<Map<String, dynamic>>>(
            loading: _loading,
            error: _error,
            data: _schools,
            onRetry: _load,
            builder: (_) => ResponsiveTable<Map<String, dynamic>>(
              rows: list,
              empty: const EmptyState(title: 'No matching subscriptions'),
              cols: [
                TableCol(
                  head: 'School',
                  lead: true,
                  cell: (s) => InkWell(
                    onTap: () => context.go('/super-admin/schools/${s['id']}'),
                    child: Text('${s['name']} (${s['code']})', style: const TextStyle(color: KakshaColors.blue, fontWeight: FontWeight.w700)),
                  ),
                ),
                TableCol(head: 'Plan', cell: (s) => Text('${(s['subscription'] as Map)['plan'] ?? ''}')),
                TableCol(head: 'Status', cell: (s) => StatusBadge(value: '${(s['subscription'] as Map)['status'] ?? 'trial'}')),
                TableCol(head: 'Renews', cell: (s) => Text(Formatting.fmtDate((s['subscription'] as Map)['renewsOn'] as String?))),
                TableCol(head: 'Billing email', cell: (s) => Text('${(s['subscription'] as Map)['billingContact'] ?? '—'}')),
                TableCol(head: 'Actions', cell: (s) => OutlinedButton(onPressed: () => _editSub(s), child: const Text('Update plan'))),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
