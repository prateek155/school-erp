import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/config.dart';
import '../../core/portal_flavor.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../../data/services/api_client.dart';
import '../core/widgets.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.session});
  final SessionController session;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  late String _selectedPortal;
  final _idCtrl = TextEditingController();
  final _pwCtrl = TextEditingController();
  bool _busy = false;
  bool _obscure = true;
  String _error = '';
  bool _suspended = false;

  @override
  void initState() {
    super.initState();
    _selectedPortal = widget.session.flavor == PortalFlavor.unified
        ? 'admin'
        : widget.session.flavor.backendPortalId;
    final notice = widget.session.suspensionNotice;
    if (notice != null && notice.isNotEmpty) {
      _error = notice;
      _suspended = true;
    }
  }

  @override
  void dispose() {
    _idCtrl.dispose();
    _pwCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final id = _idCtrl.text.trim();
    final pw = _pwCtrl.text;
    if (id.isEmpty) {
      setState(() {
        _error = 'Enter your User ID or email address.';
        _suspended = false;
      });
      return;
    }
    if (pw.isEmpty) {
      setState(() {
        _error = 'Enter your password.';
        _suspended = false;
      });
      return;
    }

    setState(() {
      _busy = true;
      _error = '';
      _suspended = false;
    });
    widget.session.clearSuspensionNotice();

    try {
      await widget.session.signIn(
        identifier: id,
        password: pw,
        portal: _selectedPortal,
      );
      if (!mounted) return;
      context.go(SessionController.homeRouteForRole(widget.session.me!.user.role));
    } catch (e) {
      if (!mounted) return;
      final isSuspended = e is ApiException && e.code == 'suspended';
      setState(() {
        _busy = false;
        _error = e.toString();
        _suspended = isSuspended;
      });
      appToast.error(e.toString(), title: isSuspended ? 'Account Suspended' : 'Sign-in failed');
    }
  }

  Future<void> _editServerUrl() async {
    await showFormDialog(
      context,
      title: 'API Server URL',
      intro: 'For same Wi-Fi testing use your PC IP (e.g. http://10.199.86.227:8787). For production use your HTTPS backend URL.',
      submitLabel: 'Save URL',
      initial: {'url': widget.session.api.baseUrl},
      fields: const [
        FormFieldSpec(name: 'url', label: 'Backend server URL', requiredField: true, placeholder: 'http://10.199.86.227:8787'),
      ],
      onSubmit: (v) async {
        await widget.session.saveServerUrl((v['url'] ?? '').toString());
        if (mounted) setState(() {});
        appToast.success('Server URL updated');
      },
    );
  }

  Future<void> _openForgotPassword() async {
    final ctrl = TextEditingController(text: _idCtrl.text.trim());
    await showDialog<void>(
      context: context,
      builder: (ctx) {
        var busy = false;
        var dialogError = '';
        String? sentEmail;
        return StatefulBuilder(
          builder: (ctx, setState) => AlertDialog(
            title: const Text('Forgot your password?', style: TextStyle(fontWeight: FontWeight.w700)),
            content: SizedBox(
              width: 460,
              child: sentEmail != null
                  ? CalloutBanner(
                      tone: BadgeTone.info,
                      title: 'Password reset email sent',
                      message:
                          'We sent a Firebase password reset link to $sentEmail. Open the link in your email to choose a new password, then sign in again.',
                    )
                  : Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          'Enter your User ID or registered email for ${PortalFlavor.forBackendPortal(_selectedPortal).title}. We will send a password reset link via Firebase Auth.',
                          style: const TextStyle(color: KakshaColors.muted, fontSize: 13.5),
                        ),
                        const SizedBox(height: 12),
                        if (dialogError.isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 10),
                            child: CalloutBanner(message: dialogError, tone: BadgeTone.bad),
                          ),
                        TextField(
                          controller: ctrl,
                          decoration: const InputDecoration(
                            labelText: 'User ID or Email',
                            hintText: 'e.g. ADM-1003 or name@school.edu',
                          ),
                        ),
                      ],
                    ),
            ),
            actions: [
              OutlinedButton(
                onPressed: busy ? null : () => Navigator.of(ctx).pop(),
                child: Text(sentEmail != null ? 'Close' : 'Cancel'),
              ),
              if (sentEmail == null)
                FilledButton(
                  onPressed: busy
                      ? null
                      : () async {
                          if (ctrl.text.trim().isEmpty) {
                            setState(() => dialogError = 'Enter your User ID or email address.');
                            return;
                          }
                          setState(() {
                            busy = true;
                            dialogError = '';
                          });
                          try {
                            final email = await widget.session.auth.sendPasswordReset(
                              identifier: ctrl.text.trim(),
                              portal: _selectedPortal,
                            );
                            if (ctx.mounted) setState(() { busy = false; sentEmail = email; });
                            appToast.success('Password reset email sent to $email');
                          } catch (e) {
                            if (ctx.mounted) setState(() { busy = false; dialogError = e.toString(); });
                          }
                        },
                  child: Text(busy ? 'Sending…' : 'Send reset link'),
                ),
            ],
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final locked = widget.session.flavor != PortalFlavor.unified;
    final flavorInfo = PortalFlavor.forBackendPortal(_selectedPortal);
    final wide = MediaQuery.sizeOf(context).width >= 880;
    final showHomeBack = widget.session.flavor == PortalFlavor.family || widget.session.flavor == PortalFlavor.faculty;

    final sidePanel = Container(
      decoration: const BoxDecoration(gradient: KakshaColors.heroGradient),
      padding: EdgeInsets.all(wide ? 44 : 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(11),
                      border: Border.all(color: Colors.white.withValues(alpha: 0.22)),
                    ),
                    child: const Icon(Icons.school_rounded, color: Colors.white, size: 22),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      locked ? '${AppConfig.productName} · ${flavorInfo.shortLabel}' : AppConfig.productName,
                      style: const TextStyle(color: Colors.white, fontSize: 25, fontWeight: FontWeight.w800),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              Text(
                locked
                    ? flavorInfo.subtitle
                    : 'One multi-tenant platform for schools. Dedicated portals for Platform Owners, School Admins, Faculty, and Families.',
                style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 15, height: 1.5),
              ),
              const SizedBox(height: 26),
              const _SideBullet(title: 'Super Admin (Platform Owner)', body: 'Control center, all users directory, suspension with reason & global audit logs.'),
              const _SideBullet(title: 'School Admin', body: 'Isolated tenant records, admissions, attendance, timetable, exams, fees & kiosks.'),
              const _SideBullet(title: 'Faculty Portal', body: 'Assigned classes only, registers, marks, homework, attendance & parent messages.'),
              const _SideBullet(title: 'Student & Parent Portal', body: 'Dedicated student homepage, attendance, timetable, report cards & fees.'),
            ],
          ),
          const SizedBox(height: 20),
          const Text(
            'Encrypted multi-school workspace with strict data isolation.',
            style: TextStyle(color: Color(0xFF94A3B8), fontSize: 12.5),
          ),
        ],
      ),
    );

    final placeholder = switch (_selectedPortal) {
      'platform' => 'PLT-1000 or owner@yourdomain.com',
      'admin' => 'ADM-1003 or office@school.edu',
      'teacher' => 'DPS-T01@school.edu or teacher email',
      _ => 'Student User ID, real email, or parent email',
    };

    final formPanel = Center(
      child: SingleChildScrollView(
        padding: EdgeInsets.all(wide ? 44 : 20),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 460),
          child: Card(
            child: Padding(
              padding: const EdgeInsets.all(28),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (showHomeBack)
                    Align(
                      alignment: Alignment.centerLeft,
                      child: Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: TextButton.icon(
                          style: TextButton.styleFrom(padding: EdgeInsets.zero),
                          onPressed: () => context.go('/'),
                          icon: const Icon(Icons.arrow_back_rounded, size: 16),
                          label: Text('Back to ${flavorInfo.shortLabel} Homepage'),
                        ),
                      ),
                    ),
                  Text(
                    locked ? '${flavorInfo.title} — Sign in' : 'Sign in',
                    style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: KakshaColors.ink),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    locked
                        ? 'Only accounts belonging to ${flavorInfo.shortLabel} can sign in on this portal.'
                        : 'Select your portal and enter your User ID or email address.',
                    style: const TextStyle(color: KakshaColors.muted, fontSize: 14),
                  ),
                  const SizedBox(height: 18),
                  if (!locked)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 16),
                      child: SegmentedButton<String>(
                        showSelectedIcon: false,
                        segments: const [
                          ButtonSegment(value: 'admin', label: Text('Admin')),
                          ButtonSegment(value: 'teacher', label: Text('Faculty')),
                          ButtonSegment(value: 'family', label: Text('Family')),
                          ButtonSegment(value: 'platform', label: Text('Owner')),
                        ],
                        selected: {_selectedPortal},
                        onSelectionChanged: (s) => setState(() {
                          _selectedPortal = s.first;
                          _error = '';
                          _suspended = false;
                        }),
                      ),
                    ),
                  TextField(
                    controller: _idCtrl,
                    maxLength: 254,
                    decoration: InputDecoration(
                      labelText: 'User ID or Email',
                      hintText: placeholder,
                      counterText: '',
                      prefixIcon: const Icon(Icons.person_outline, size: 19),
                    ),
                    onSubmitted: (_) => _submit(),
                  ),
                  const SizedBox(height: 14),
                  TextField(
                    controller: _pwCtrl,
                    obscureText: _obscure,
                    maxLength: 128,
                    decoration: InputDecoration(
                      labelText: 'Password',
                      counterText: '',
                      prefixIcon: const Icon(Icons.lock_outline, size: 19),
                      suffixIcon: IconButton(
                        tooltip: _obscure ? 'Show password' : 'Hide password',
                        icon: Icon(_obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                        onPressed: () => setState(() => _obscure = !_obscure),
                      ),
                    ),
                    onSubmitted: (_) => _submit(),
                  ),
                  if (_error.isNotEmpty) ...[
                    const SizedBox(height: 14),
                    CalloutBanner(
                      title: _suspended ? 'Account Suspended' : null,
                      message: _error,
                      tone: BadgeTone.bad,
                    ),
                  ],
                  const SizedBox(height: 18),
                  FilledButton(
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                    onPressed: _busy ? null : _submit,
                    child: Text(_busy ? 'Signing in…' : 'Sign in'),
                  ),
                  const SizedBox(height: 8),
                  Center(
                    child: TextButton(
                      onPressed: _busy ? null : _openForgotPassword,
                      child: const Text('Forgot your password?'),
                    ),
                  ),
                  if (!kIsWeb) ...[
                    const SizedBox(height: 4),
                    Center(
                      child: TextButton.icon(
                        onPressed: _busy ? null : _editServerUrl,
                        icon: const Icon(Icons.dns_outlined, size: 14),
                        label: Text(
                          'Server: ${widget.session.api.baseUrl}',
                          style: const TextStyle(fontSize: 12),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );

    return Scaffold(
      body: wide
          ? Row(
              children: [
                Expanded(flex: 5, child: sidePanel),
                Expanded(flex: 6, child: formPanel),
              ],
            )
          : SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [sidePanel, formPanel],
              ),
            ),
    );
  }
}

class _SideBullet extends StatelessWidget {
  const _SideBullet({required this.title, required this.body});
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(vertical: 11),
      decoration: const BoxDecoration(border: Border(top: BorderSide(color: Color(0x26FFFFFF)))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 14)),
          const SizedBox(height: 3),
          Text(body, style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 13, height: 1.4)),
        ],
      ),
    );
  }
}
