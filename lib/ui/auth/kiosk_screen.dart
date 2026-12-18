import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/config.dart';
import '../../core/toast.dart';
import '../../data/repositories/session_controller.dart';
import '../core/widgets.dart';

class KioskScreen extends StatefulWidget {
  const KioskScreen({super.key, required this.session, this.keyParam});
  final SessionController session;
  final String? keyParam;

  @override
  State<KioskScreen> createState() => _KioskScreenState();
}

class _KioskScreenState extends State<KioskScreen> {
  bool _justActivated = false;

  @override
  void initState() {
    super.initState();
    final supplied = (widget.keyParam ?? '').trim();
    if (supplied.isNotEmpty) {
      widget.session.saveKioskKey(supplied).then((_) {
        if (!mounted) return;
        setState(() => _justActivated = true);
        appToast.success('Kiosk link saved on this device');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final active = widget.session.hasKioskKey;
    final teacherSignedIn = widget.session.me?.user.role == 'teacher';
    return Scaffold(
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('${AppConfig.productName} · School attendance kiosk', style: const TextStyle(fontSize: 13, color: Colors.black54)),
                const SizedBox(height: 4),
                Text(
                  active ? 'This device is set up as a school kiosk' : 'Activate the school kiosk',
                  style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 16),
                if (active)
                  CalloutBanner(
                    tone: BadgeTone.info,
                    title: _justActivated ? 'Kiosk link saved on this computer.' : 'This device is linked to your school’s attendance kiosk.',
                    message: 'Teachers can now sign in here to set up face attendance and check in or out using the school camera.',
                    child: Wrap(
                      spacing: 10,
                      runSpacing: 8,
                      children: [
                        FilledButton(
                          onPressed: () => context.go(teacherSignedIn ? '/teacher/my-attendance' : '/login'),
                          child: Text(teacherSignedIn ? 'Open my attendance' : 'Open teacher sign-in'),
                        ),
                        OutlinedButton(
                          onPressed: () async {
                            await widget.session.clearKioskKey();
                            if (!mounted) return;
                            setState(() => _justActivated = false);
                            appToast.info('Kiosk setup removed from this device');
                          },
                          child: const Text('Remove kiosk setup'),
                        ),
                      ],
                    ),
                  )
                else
                  const CalloutBanner(
                    tone: BadgeTone.warn,
                    title: 'Open the kiosk link from the school office on this device',
                    message: 'The office creates the kiosk under Staff attendance → School camera kiosks and copies its setup link.',
                  ),
                const SizedBox(height: 16),
                TextButton(onPressed: () => context.go('/login'), child: const Text('← Back to sign in')),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
