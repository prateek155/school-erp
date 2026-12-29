import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/config.dart';
import '../../core/format.dart';
import '../../core/portal_flavor.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../../domain/models.dart';
import 'widgets.dart';

class NavItemSpec {
  const NavItemSpec({
    required this.to,
    required this.label,
    required this.icon,
    this.module,
    this.roles,
    this.feesRule = false,
  });

  final String to;
  final String label;
  final IconData icon;
  final String? module;
  final List<String>? roles;
  final bool feesRule;
}

class NavGroupSpec {
  const NavGroupSpec({this.title, required this.items});
  final String? title;
  final List<NavItemSpec> items;
}

const Map<String, List<NavGroupSpec>> kPortalNav = {
  'platform': [
    NavGroupSpec(title: 'Control Center', items: [
      NavItemSpec(to: '/platform', label: 'Dashboard', icon: Icons.dashboard_outlined),
      NavItemSpec(to: '/platform/schools', label: 'Schools', icon: Icons.apartment_outlined),
      NavItemSpec(to: '/platform/users', label: 'All users', icon: Icons.group_outlined),
    ]),
    NavGroupSpec(title: 'Platform Controls', items: [
      NavItemSpec(to: '/platform/modules', label: 'Modules matrix', icon: Icons.extension_outlined),
      NavItemSpec(to: '/platform/billing', label: 'Subscriptions', icon: Icons.credit_card_outlined),
      NavItemSpec(to: '/platform/support', label: 'Support & broadcasts', icon: Icons.campaign_outlined),
      NavItemSpec(to: '/platform/audit', label: 'Global audit logs', icon: Icons.history),
    ]),
  ],
  'admin': [
    NavGroupSpec(items: [
      NavItemSpec(to: '/admin', label: 'Dashboard', icon: Icons.dashboard_outlined),
    ]),
    NavGroupSpec(title: 'People', items: [
      NavItemSpec(to: '/admin/students', label: 'Students', icon: Icons.school_outlined),
      NavItemSpec(to: '/admin/guardians', label: 'Parents & guardians', icon: Icons.family_restroom_outlined),
      NavItemSpec(to: '/admin/teachers', label: 'Teachers', icon: Icons.person_outline),
      NavItemSpec(to: '/admin/staff-attendance', label: 'Staff attendance', icon: Icons.badge_outlined, module: 'attendance'),
      NavItemSpec(to: '/admin/admissions', label: 'Admissions', icon: Icons.how_to_reg_outlined),
    ]),
    NavGroupSpec(title: 'Academics', items: [
      NavItemSpec(to: '/admin/classes', label: 'Classes & subjects', icon: Icons.class_outlined),
      NavItemSpec(to: '/admin/attendance', label: 'Attendance', icon: Icons.fact_check_outlined, module: 'attendance'),
      NavItemSpec(to: '/admin/timetable', label: 'Timetable', icon: Icons.calendar_view_week_outlined, module: 'timetable'),
      NavItemSpec(to: '/admin/exams', label: 'Exams & results', icon: Icons.grading_outlined, module: 'exams'),
      NavItemSpec(to: '/admin/homework', label: 'Homework', icon: Icons.menu_book_outlined, module: 'homework'),
    ]),
    NavGroupSpec(title: 'Office', items: [
      NavItemSpec(to: '/admin/fees', label: 'Fees', icon: Icons.payments_outlined, module: 'fees'),
      NavItemSpec(to: '/admin/notices', label: 'Notices', icon: Icons.campaign_outlined, module: 'communication'),
      NavItemSpec(to: '/admin/requests', label: 'Requests from families', icon: Icons.forum_outlined, module: 'communication'),
      NavItemSpec(to: '/admin/reports', label: 'Reports & CSV exports', icon: Icons.download_outlined),
    ]),
    NavGroupSpec(title: 'Administration', items: [
      NavItemSpec(to: '/admin/accounts', label: 'Accounts & access', icon: Icons.admin_panel_settings_outlined),
      NavItemSpec(to: '/admin/calendar', label: 'Calendars', icon: Icons.event_outlined),
      NavItemSpec(to: '/admin/settings', label: 'School settings', icon: Icons.settings_outlined),
      NavItemSpec(to: '/admin/plan', label: 'Plan & modules', icon: Icons.extension_outlined),
      NavItemSpec(to: '/admin/audit', label: 'School audit log', icon: Icons.history),
    ]),
  ],
  'teacher': [
    NavGroupSpec(items: [
      NavItemSpec(to: '/teacher', label: 'Today', icon: Icons.today_outlined),
      NavItemSpec(to: '/teacher/my-attendance', label: 'My attendance', icon: Icons.fingerprint, module: 'attendance'),
      NavItemSpec(to: '/teacher/classes', label: 'My classes', icon: Icons.class_outlined),
      NavItemSpec(to: '/teacher/calendar', label: 'Calendar', icon: Icons.event_outlined),
      NavItemSpec(to: '/teacher/attendance', label: 'Attendance', icon: Icons.fact_check_outlined, module: 'attendance'),
      NavItemSpec(to: '/teacher/marks', label: 'Exams & marks', icon: Icons.grading_outlined, module: 'exams'),
      NavItemSpec(to: '/teacher/homework', label: 'Homework', icon: Icons.menu_book_outlined, module: 'homework'),
      NavItemSpec(to: '/teacher/timetable', label: 'Timetable', icon: Icons.calendar_view_week_outlined, module: 'timetable'),
      NavItemSpec(to: '/teacher/notices', label: 'Notices', icon: Icons.campaign_outlined, module: 'communication'),
      NavItemSpec(to: '/teacher/messages', label: 'Messages with parents', icon: Icons.forum_outlined, module: 'communication'),
    ]),
  ],
  'family': [
    NavGroupSpec(items: [
      NavItemSpec(to: '/family', label: 'Overview', icon: Icons.home_outlined),
      NavItemSpec(to: '/family/calendar', label: 'Calendar', icon: Icons.event_outlined),
      NavItemSpec(to: '/family/timetable', label: 'Timetable', icon: Icons.calendar_view_week_outlined, module: 'timetable'),
      NavItemSpec(to: '/family/attendance', label: 'Attendance', icon: Icons.fact_check_outlined, module: 'attendance'),
      NavItemSpec(to: '/family/homework', label: 'Homework', icon: Icons.menu_book_outlined, module: 'homework'),
      NavItemSpec(to: '/family/results', label: 'Exams & results', icon: Icons.grading_outlined, module: 'exams'),
      NavItemSpec(to: '/family/fees', label: 'Fees', icon: Icons.payments_outlined, module: 'fees', feesRule: true),
      NavItemSpec(to: '/family/notices', label: 'Notices', icon: Icons.campaign_outlined, module: 'communication'),
      NavItemSpec(to: '/family/requests', label: 'Requests to school', icon: Icons.forum_outlined, module: 'communication'),
    ]),
  ],
};

class AppShell extends StatefulWidget {
  const AppShell({
    super.key,
    required this.session,
    required this.portal,
    required this.currentPath,
    required this.child,
    this.topBar,
  });

  final SessionController session;
  final String portal;
  final String currentPath;
  final Widget child;
  final Widget? topBar;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  bool _forcedPromptShown = false;
  final ScrollController _navScrollCtrl = ScrollController();

  @override
  void dispose() {
    _navScrollCtrl.dispose();
    super.dispose();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _maybeForcePasswordChange();
  }

  @override
  void didUpdateWidget(covariant AppShell oldWidget) {
    super.didUpdateWidget(oldWidget);
    _maybeForcePasswordChange();
  }

  void _maybeForcePasswordChange() {
    final mustChange = widget.session.me?.user.mustChangePassword == true;
    if (mustChange && !_forcedPromptShown) {
      _forcedPromptShown = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        showChangePasswordDialog(context, widget.session, forced: true);
      });
    } else if (!mustChange) {
      _forcedPromptShown = false;
    }
  }

  Future<void> _openNotificationsInbox() async {
    await showDialog<void>(
      context: context,
      builder: (ctx) => _NotificationsInboxDialog(session: widget.session),
    );
  }

  @override
  Widget build(BuildContext context) {
    final me = widget.session.me;
    if (me == null) return const AppShellSkeleton();
    final user = me.user;
    final school = me.school;
    if (school?.status == 'suspended') {
      return _SuspendedScreen(session: widget.session, me: me);
    }

    final wide = MediaQuery.sizeOf(context).width >= 900;
    final title = school?.name ?? AppConfig.productName;
    final portalLabel = PortalFlavor.forBackendPortal(widget.portal).title;
    final groups = kPortalNav[widget.portal] ?? [];
    final showInbox = widget.portal != 'platform';

    bool itemVisible(NavItemSpec i) {
      if (i.module != null && !widget.session.hasModule(i.module!)) return false;
      if (i.roles != null && !i.roles!.contains(user.role)) return false;
      if (i.feesRule && user.role != 'parent' && !(school?.studentsCanSeeFees ?? false)) return false;
      return true;
    }

    Widget sidebarContent({required bool inDrawer}) {
      final roleLabel = switch (user.role) {
        'platform' => 'Platform staff',
        'admin' => 'School administrator',
        'teacher' => 'Teacher',
        'student' => 'Student',
        'parent' => 'Parent or guardian',
        _ => user.role,
      };
      return Container(
        width: 264,
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Color(0xFF0F172A), Color(0xFF17223B)],
          ),
        ),
        child: SafeArea(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                padding: const EdgeInsets.fromLTRB(18, 20, 18, 16),
                decoration: const BoxDecoration(
                  border: Border(bottom: BorderSide(color: Color(0x1FFFFFFF))),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        gradient: KakshaColors.accentGradient,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: const Icon(Icons.school_rounded, color: Colors.white, size: 20),
                    ),
                    const SizedBox(width: 11),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 15.5)),
                          const SizedBox(height: 1),
                          Text(portalLabel, style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 12)),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: Scrollbar(
                  controller: _navScrollCtrl,
                  thumbVisibility: true,
                  child: ListView(
                    controller: _navScrollCtrl,
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    children: [
                      for (final g in groups) ...[
                        if (g.items.any(itemVisible)) ...[
                          if (g.title != null)
                            Padding(
                              padding: const EdgeInsets.fromLTRB(10, 8, 10, 3),
                              child: Text(
                                g.title!,
                                style: const TextStyle(color: Color(0xFF9FB0CC), fontSize: 11.5, fontWeight: FontWeight.w600),
                              ),
                            ),
                          for (final item in g.items.where(itemVisible))
                            _NavTile(
                              item: item,
                              selected: widget.currentPath == item.to ||
                                  (item.to != '/${widget.portal}' && widget.currentPath.startsWith('${item.to}/')),
                              onTap: () {
                                if (inDrawer) Navigator.of(context).pop();
                                context.go(item.to);
                              },
                            ),
                        ],
                      ],
                    ],
                  ),
                ),
              ),
              Container(
                padding: const EdgeInsets.fromLTRB(18, 14, 18, 16),
                decoration: const BoxDecoration(
                  border: Border(top: BorderSide(color: Color(0x1FFFFFFF))),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(user.name, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 14)),
                    Text(roleLabel, style: const TextStyle(color: Color(0xFFDFE6F2), fontSize: 13)),
                    Text(user.loginId, style: const TextStyle(color: Color(0xFFB8C4D9), fontSize: 12)),
                    if (user.role == 'student' && user.email.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(user.email, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Color(0xFF93C5FD), fontSize: 11.5)),
                    ],
                    const SizedBox(height: 10),
                    if (user.role == 'student') ...[
                      OutlinedButton(
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size.fromHeight(40),
                          foregroundColor: Colors.white,
                          backgroundColor: Colors.transparent,
                          side: const BorderSide(color: Color(0x59FFFFFF)),
                        ),
                        onPressed: () {
                          if (inDrawer) Navigator.of(context).pop();
                          showUpdateEmailDialog(context, widget.session);
                        },
                        child: const Text('Update recovery email'),
                      ),
                      const SizedBox(height: 8),
                    ],
                    OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size.fromHeight(40),
                        foregroundColor: Colors.white,
                        backgroundColor: Colors.transparent,
                        side: const BorderSide(color: Color(0x59FFFFFF)),
                      ),
                      onPressed: () {
                        if (inDrawer) Navigator.of(context).pop();
                        showChangePasswordDialog(context, widget.session);
                      },
                      child: const Text('Change password'),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size.fromHeight(40),
                        foregroundColor: Colors.white,
                        backgroundColor: Colors.transparent,
                        side: const BorderSide(color: Color(0x59FFFFFF)),
                      ),
                      onPressed: () {
                        if (inDrawer) Navigator.of(context).pop();
                        widget.session.signOut();
                      },
                      child: const Text('Sign out'),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
    }

    final mainBody = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (wide && showInbox)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 10),
            decoration: const BoxDecoration(
              color: KakshaColors.surface,
              border: Border(bottom: BorderSide(color: KakshaColors.rule)),
            ),
            child: Row(
              children: [
                Text(portalLabel, style: const TextStyle(color: KakshaColors.muted, fontWeight: FontWeight.w600, fontSize: 13)),
                const Spacer(),
                OutlinedButton.icon(
                  onPressed: _openNotificationsInbox,
                  icon: const Icon(Icons.notifications_none_rounded, size: 17),
                  label: const Text('Alerts & notices'),
                ),
              ],
            ),
          ),
        if (widget.topBar != null) widget.topBar!,
          Expanded(
          child: SingleChildScrollView(
            padding: EdgeInsets.symmetric(horizontal: wide ? 28 : 14, vertical: wide ? 24 : 16),
            child: Align(
              alignment: Alignment.topLeft,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 1220),
                child: AnimatedSwitcher(
                  duration: const Duration(milliseconds: 140),
                  child: widget.child,
                ),
              ),
            ),
          ),
        ),
      ],
    );

    if (wide) {
      return Scaffold(
        body: Row(
          children: [
            sidebarContent(inDrawer: false),
            Expanded(child: mainBody),
          ],
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(title),
        actions: [
          if (showInbox)
            IconButton(
              tooltip: 'Alerts & notices',
              onPressed: _openNotificationsInbox,
              icon: const Icon(Icons.notifications_none_rounded),
            ),
        ],
      ),
      drawer: Drawer(child: sidebarContent(inDrawer: true)),
      body: mainBody,
    );
  }
}

class _NavTile extends StatelessWidget {
  const _NavTile({required this.item, required this.selected, required this.onTap});
  final NavItemSpec item;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        decoration: BoxDecoration(
          color: selected ? Colors.white.withValues(alpha: 0.14) : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
          border: selected ? Border.all(color: Colors.white.withValues(alpha: 0.18)) : null,
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8.5),
            child: Row(
              children: [
                Icon(item.icon, size: 18, color: selected ? const Color(0xFF93C5FD) : const Color(0xFFCBD5E1)),
                const SizedBox(width: 11),
                Expanded(
                  child: Text(
                    item.label,
                    style: TextStyle(
                      color: selected ? Colors.white : const Color(0xFFCBD5E1),
                      fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                      fontSize: 13.5,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SuspendedScreen extends StatelessWidget {
  const _SuspendedScreen({required this.session, required this.me});
  final SessionController session;
  final MeData me;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 640),
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: CalloutBanner(
              title: '${me.school?.name ?? 'School'} is suspended',
              message:
                  'This workspace has been suspended by the platform owner. Your school’s records are kept and will be available again when access is restored.\n\nContact support: ${me.support.email}, ${me.support.phone} (${me.support.hours}).',
              tone: BadgeTone.bad,
              child: OutlinedButton(onPressed: session.signOut, child: const Text('Sign out')),
            ),
          ),
        ),
      ),
    );
  }
}

class ModuleGate extends StatelessWidget {
  const ModuleGate({super.key, required this.session, required this.module, required this.child});
  final SessionController session;
  final String module;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (session.hasModule(module)) return child;
    final me = session.me!;
    final info = moduleInfo(module);
    final isAdmin = me.user.role == 'admin';
    return CalloutBanner(
      title: '${info.name} is not enabled',
      tone: BadgeTone.warn,
      message: isAdmin
          ? '${me.school?.name ?? 'Your school'} does not have this module switched on. Contact the platform owner: ${me.support.email}, ${me.support.phone} (${me.support.hours}).'
          : 'Your school does not use this feature here. Please ask the school office if you need this information.',
      child: isAdmin
          ? OutlinedButton(onPressed: () => context.go('/admin/plan'), child: const Text('See your modules and plan'))
          : null,
    );
  }
}

class NotFoundView extends StatelessWidget {
  const NotFoundView({super.key, required this.session});
  final SessionController session;

  @override
  Widget build(BuildContext context) {
    final role = session.me?.user.role;
    return CalloutBanner(
      title: 'Page not found',
      message: 'This page does not exist or has moved.',
      child: role != null
          ? OutlinedButton(
              onPressed: () => context.go(SessionController.homeRouteForRole(role)),
              child: const Text('Go to the start page'),
            )
          : null,
    );
  }
}

Future<void> showUpdateEmailDialog(BuildContext context, SessionController session) async {
  final currentEmail = session.me?.user.email.trim() ?? '';
  final needsPassword = currentEmail.isEmpty && session.auth.firebaseEnabled;
  final emailCtrl = TextEditingController(text: currentEmail);
  final pwCtrl = TextEditingController();
  var busy = false;
  var formError = '';

  await showDialog<void>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setState) => AlertDialog(
        title: Text(currentEmail.isEmpty ? 'Add your email' : 'Update your email', style: const TextStyle(fontWeight: FontWeight.w700)),
        content: SizedBox(
          width: 440,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Save your real email address so you can sign in with email too and receive Forgot Password reset links.',
                style: TextStyle(color: KakshaColors.muted, fontSize: 13.5),
              ),
              const SizedBox(height: 12),
              if (formError.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: CalloutBanner(message: formError, tone: BadgeTone.bad),
                ),
              TextField(
                controller: emailCtrl,
                keyboardType: TextInputType.emailAddress,
                decoration: const InputDecoration(
                  labelText: 'Real email address',
                  hintText: 'e.g. student.name@gmail.com',
                ),
              ),
              if (needsPassword) ...[
                const SizedBox(height: 12),
                TextField(
                  controller: pwCtrl,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'Current password',
                    hintText: 'Needed once to link Firebase Auth with this email',
                  ),
                ),
              ],
            ],
          ),
        ),
        actions: [
          OutlinedButton(
            onPressed: busy ? null : () => Navigator.of(ctx).pop(),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: busy
                ? null
                : () async {
                    final next = emailCtrl.text.trim();
                    final pw = pwCtrl.text;
                    if (next.isEmpty) {
                      setState(() => formError = 'Enter your email address.');
                      return;
                    }
                    if (needsPassword && pw.isEmpty) {
                      setState(() => formError = 'Enter your current password to link this email.');
                      return;
                    }
                    setState(() {
                      busy = true;
                      formError = '';
                    });
                    try {
                      await session.call('updateMyEmail', [next, if (pw.isNotEmpty) pw]);
                      if (needsPassword) {
                        await session.signIn(identifier: next, password: pw, portal: 'family');
                      } else {
                        await session.refresh();
                      }
                      appToast.success('Email saved! Forgot Password links will now go to $next');
                      if (ctx.mounted) Navigator.of(ctx).pop();
                    } catch (e) {
                      if (ctx.mounted) {
                        setState(() {
                          busy = false;
                          formError = e.toString();
                        });
                      }
                    }
                  },
            child: Text(busy ? 'Saving…' : 'Save email'),
          ),
        ],
      ),
    ),
  );
}

Future<void> showChangePasswordDialog(
  BuildContext context,
  SessionController session, {
  bool forced = false,
}) async {
  final user = session.me!.user;
  final onceOnly = user.role == 'teacher' || user.role == 'student';
  final resetBy = 'the school office or the calendar and timetable faculty';
  final lastChanged = user.passwordChangedAt != null ? DateTime.tryParse(user.passwordChangedAt!) : null;
  final locked = !forced && onceOnly && lastChanged != null;
  final cooling = !forced && !locked && lastChanged != null && lastChanged.add(const Duration(hours: 24)).isAfter(DateTime.now());

  if (locked || cooling) {
    return showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Change password', style: TextStyle(fontWeight: FontWeight.w700)),
        content: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 460),
          child: CalloutBanner(
            tone: BadgeTone.warn,
            title: locked ? 'Your password is already set' : 'One change every 24 hours',
            message: locked
                ? 'You can choose your own password once. To change it again, ask $resetBy to reset it for you.'
                : 'Your password was changed recently. Please wait 24 hours before changing it again.',
          ),
        ),
        actions: [
          FilledButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
        ],
      ),
    );
  }

  final currentCtrl = TextEditingController();
  final nextCtrl = TextEditingController();
  final confirmCtrl = TextEditingController();

  return showDialog<void>(
    context: context,
    barrierDismissible: !forced,
    builder: (ctx) {
      var busy = false;
      var formError = '';
      return StatefulBuilder(
        builder: (ctx, setState) => AlertDialog(
          title: Text(forced ? 'Choose your own password' : 'Change password', style: const TextStyle(fontWeight: FontWeight.w700)),
          content: SizedBox(
            width: 440,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (forced)
                  const Padding(
                    padding: EdgeInsets.only(bottom: 12),
                    child: Text(
                      'This account was created with an initial password. Choose your own before continuing.',
                      style: TextStyle(color: KakshaColors.muted, fontSize: 13.5),
                    ),
                  ),
                if (formError.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: CalloutBanner(message: formError, tone: BadgeTone.bad),
                  ),
                TextField(
                  controller: currentCtrl,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'Current password'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: nextCtrl,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'New password',
                    helperText: 'At least 8 characters, with letters and at least one number.',
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: confirmCtrl,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'New password again'),
                ),
              ],
            ),
          ),
          actions: [
            OutlinedButton(
              onPressed: busy
                  ? null
                  : () {
                      Navigator.of(ctx).pop();
                      if (forced) session.signOut();
                    },
              child: Text(forced ? 'Sign out' : 'Cancel'),
            ),
            FilledButton(
              onPressed: busy
                  ? null
                  : () async {
                      if (currentCtrl.text.isEmpty || nextCtrl.text.isEmpty || confirmCtrl.text.isEmpty) {
                        setState(() => formError = 'Fill in all password fields.');
                        return;
                      }
                      if (nextCtrl.text != confirmCtrl.text) {
                        setState(() => formError = 'The two new passwords do not match.');
                        return;
                      }
                      setState(() {
                        busy = true;
                        formError = '';
                      });
                      try {
                        await session.auth.changePassword(
                          token: session.token,
                          currentPassword: currentCtrl.text,
                          newPassword: nextCtrl.text,
                        );
                        await session.refresh();
                        appToast.success('Password updated successfully');
                        if (ctx.mounted) Navigator.of(ctx).pop();
                      } catch (e) {
                        if (ctx.mounted) {
                          setState(() {
                            busy = false;
                            formError = e.toString();
                          });
                        }
                      }
                    },
              child: Text(busy ? 'Saving…' : forced ? 'Save & continue' : 'Save password'),
            ),
          ],
        ),
      );
    },
  );
}

class _NotificationsInboxDialog extends StatefulWidget {
  const _NotificationsInboxDialog({required this.session});
  final SessionController session;

  @override
  State<_NotificationsInboxDialog> createState() => _NotificationsInboxDialogState();
}

class _NotificationsInboxDialogState extends State<_NotificationsInboxDialog> {
  List<Map<String, dynamic>> _platform = [];
  List<Map<String, dynamic>> _schoolNotices = [];
  bool _loading = true;
  String? _error;
  int _lastPushSerial = 0;

  @override
  void initState() {
    super.initState();
    _lastPushSerial = widget.session.pushSerial;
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
      final futures = <Future<dynamic>>[widget.session.call('listPlatformNotices')];
      if (widget.session.hasModule('communication')) {
        futures.add(widget.session.call('listAnnouncements'));
      }
      final res = await Future.wait(futures);
      if (!mounted) return;
      setState(() {
        _platform = (res[0] as List<dynamic>).cast<Map<String, dynamic>>();
        _schoolNotices = res.length > 1 ? (res[1] as List<dynamic>).cast<Map<String, dynamic>>() : [];
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Alerts & announcements', style: TextStyle(fontWeight: FontWeight.w700)),
      content: SizedBox(
        width: 560,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              CalloutBanner(
                tone: widget.session.fcm.isSupported ? BadgeTone.info : BadgeTone.warn,
                message: 'Push status: ${widget.session.fcm.statusNote}',
              ),
              const SizedBox(height: 12),
              if (_loading)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: ListSkeleton(rows: 3),
                )
              else if (_error != null)
                CalloutBanner(tone: BadgeTone.bad, message: _error!)
              else ...[
                const Text('Platform announcements', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                const SizedBox(height: 6),
                if (_platform.isEmpty)
                  const Text('No platform broadcasts yet.', style: TextStyle(color: KakshaColors.muted))
                else
                  for (final b in _platform)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.campaign_outlined, size: 18),
                      title: Text(b['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
                      subtitle: Text('${b['body'] ?? ''}\n${Formatting.fmtDateTime(b['createdAt'] as String?)}'),
                    ),
                if (_schoolNotices.isNotEmpty) ...[
                  const Divider(height: 20),
                  const Text('Recent school notices', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                  const SizedBox(height: 6),
                  for (final n in _schoolNotices.take(6))
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.notifications_active_outlined, size: 18),
                      title: Text(n['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
                      subtitle: Text('${n['body'] ?? ''}\n${Formatting.fmtDateTime(n['createdAt'] as String?)}'),
                    ),
                ],
              ],
            ],
          ),
        ),
      ),
      actions: [
        OutlinedButton(onPressed: _load, child: const Text('Refresh')),
        FilledButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Close')),
      ],
    );
  }
}
