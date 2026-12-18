import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/config.dart';
import '../../core/portal_flavor.dart';
import '../../core/theme.dart';
import '../../data/repositories/session_controller.dart';

class FamilyHomeScreen extends StatelessWidget {
  const FamilyHomeScreen({super.key, required this.session});
  final SessionController session;

  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 900;

    return Scaffold(
      backgroundColor: KakshaColors.page,
      body: Column(
        children: [
          // Top sticky-style modern header
          Container(
            decoration: const BoxDecoration(
              color: KakshaColors.surface,
              border: Border(bottom: BorderSide(color: KakshaColors.rule)),
            ),
            padding: EdgeInsets.symmetric(horizontal: wide ? 40 : 18, vertical: 14),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 1180),
                child: Wrap(
                  spacing: 16,
                  runSpacing: 12,
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 38,
                          height: 38,
                          decoration: BoxDecoration(
                            gradient: KakshaColors.accentGradient,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: const Icon(Icons.school_rounded, color: Colors.white, size: 22),
                        ),
                        const SizedBox(width: 12),
                        const Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              AppConfig.productName,
                              style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: KakshaColors.ink),
                            ),
                            Text(
                              'Student & Parent Portal',
                              style: TextStyle(fontSize: 12, color: KakshaColors.muted, fontWeight: FontWeight.w500),
                            ),
                          ],
                        ),
                      ],
                    ),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        if (wide) ...[
                          TextButton(onPressed: () => context.go('/privacy-policy'), child: const Text('Privacy Policy')),
                          TextButton(onPressed: () => context.go('/terms'), child: const Text('Terms')),
                          TextButton(onPressed: () => context.go('/data-deletion'), child: const Text('Data Deletion')),
                        ],
                        FilledButton.icon(
                          onPressed: () => context.go('/login'),
                          icon: const Icon(Icons.login_rounded, size: 17),
                          label: Text(session.isSignedIn ? 'Open My Portal' : 'Student / Parent Sign in'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),

          Expanded(
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // Hero section
                  Container(
                    decoration: const BoxDecoration(gradient: KakshaColors.heroGradient),
                    padding: EdgeInsets.symmetric(horizontal: wide ? 40 : 20, vertical: wide ? 64 : 38),
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 1180),
                        child: LayoutBuilder(
                          builder: (context, constraints) {
                            final split = constraints.maxWidth >= 820;
                            final heroText = Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                                  decoration: BoxDecoration(
                                    color: Colors.white.withValues(alpha: 0.12),
                                    borderRadius: BorderRadius.circular(999),
                                    border: Border.all(color: Colors.white.withValues(alpha: 0.2)),
                                  ),
                                  child: const Text(
                                    'ONE PORTAL FOR STUDENTS & PARENTS',
                                    style: TextStyle(color: Color(0xFFBFDBFE), fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 0.8),
                                  ),
                                ),
                                const SizedBox(height: 18),
                                Text(
                                  'Attendance, timetable, report cards & school updates in one fast place.',
                                  style: TextStyle(
                                    color: Colors.white,
                                    fontSize: wide ? 40 : 28,
                                    fontWeight: FontWeight.w800,
                                    height: 1.14,
                                    letterSpacing: -0.5,
                                  ),
                                ),
                                const SizedBox(height: 16),
                                const Text(
                                  'Stay connected with your school in real time. Parents can switch seamlessly across linked children, track daily attendance, pay & inspect fee receipts, and receive instant FCM push alerts.',
                                  style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 15.5, height: 1.55),
                                ),
                                const SizedBox(height: 26),
                                Wrap(
                                  spacing: 12,
                                  runSpacing: 12,
                                  children: [
                                    FilledButton.icon(
                                      style: FilledButton.styleFrom(
                                        backgroundColor: Colors.white,
                                        foregroundColor: KakshaColors.ink,
                                        padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 15),
                                      ),
                                      onPressed: () => context.go('/login'),
                                      icon: const Icon(Icons.arrow_forward_rounded, size: 18),
                                      label: const Text('Sign in to Portal'),
                                    ),
                                    OutlinedButton(
                                      style: OutlinedButton.styleFrom(
                                        foregroundColor: Colors.white,
                                        backgroundColor: Colors.white.withValues(alpha: 0.08),
                                        side: BorderSide(color: Colors.white.withValues(alpha: 0.28)),
                                        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 15),
                                      ),
                                      onPressed: () => context.go('/privacy-policy'),
                                      child: const Text('How we protect your data'),
                                    ),
                                  ],
                                ),
                              ],
                            );

                            final previewGrid = Container(
                              padding: const EdgeInsets.all(20),
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: 0.08),
                                borderRadius: BorderRadius.circular(18),
                                border: Border.all(color: Colors.white.withValues(alpha: 0.16)),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: const [
                                  _HeroStatRow(icon: Icons.verified_user_outlined, title: 'Strict School Isolation', subtitle: 'Only your own student or linked child records are ever accessible.'),
                                  SizedBox(height: 12),
                                  _HeroStatRow(icon: Icons.notifications_active_outlined, title: 'Instant FCM Push Alerts', subtitle: 'Absence alerts, homework due dates, exam results & fee updates.'),
                                  SizedBox(height: 12),
                                  _HeroStatRow(icon: Icons.devices_rounded, title: 'Web & Android Ready', subtitle: 'Fast responsive access from phone or desktop using one User ID.'),
                                ],
                              ),
                            );

                            if (split) {
                              return Row(
                                crossAxisAlignment: CrossAxisAlignment.center,
                                children: [
                                  Expanded(flex: 6, child: heroText),
                                  const SizedBox(width: 36),
                                  Expanded(flex: 5, child: previewGrid),
                                ],
                              );
                            }
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [heroText, const SizedBox(height: 28), previewGrid],
                            );
                          },
                        ),
                      ),
                    ),
                  ),

                  // Features grid
                  Padding(
                    padding: EdgeInsets.symmetric(horizontal: wide ? 40 : 18, vertical: 44),
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 1180),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              'Everything families check every day',
                              style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: KakshaColors.ink),
                            ),
                            const SizedBox(height: 6),
                            const Text(
                              'Built cleanly for parents and students with role-checked permissions and instant notifications.',
                              style: TextStyle(color: KakshaColors.muted, fontSize: 15),
                            ),
                            const SizedBox(height: 24),
                            Wrap(
                              spacing: 16,
                              runSpacing: 16,
                              children: const [
                                _FeatureCard(icon: Icons.fact_check_outlined, title: 'Daily Attendance', body: 'Check percentage summaries, day-by-day history, and same-day absence alerts.'),
                                _FeatureCard(icon: Icons.calendar_view_week_outlined, title: 'Weekly Timetable', body: 'View subject periods, timings, and assigned teachers for your class.'),
                                _FeatureCard(icon: Icons.menu_book_outlined, title: 'Homework & Tasks', body: 'See upcoming homework with subject instructions and exact due dates.'),
                                _FeatureCard(icon: Icons.grading_outlined, title: 'Exam Report Cards', body: 'Access published marks, grades, and pass status across subjects.'),
                                _FeatureCard(icon: Icons.payments_outlined, title: 'Fees & Receipts', body: 'Inspect fee invoices, due dates, balances, and verified payment receipts.'),
                                _FeatureCard(icon: Icons.forum_outlined, title: 'Parent Requests', body: 'Send leave requests or questions directly to the class teacher or school office.'),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),

                  // Footer with Privacy Policy, Terms & Conditions, and Data Deletion
                  Container(
                    color: KakshaColors.ink,
                    padding: EdgeInsets.symmetric(horizontal: wide ? 40 : 18, vertical: 34),
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 1180),
                        child: Wrap(
                          spacing: 24,
                          runSpacing: 16,
                          alignment: WrapAlignment.spaceBetween,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            const Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(AppConfig.productName, style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 16)),
                                SizedBox(height: 4),
                                Text('Multi-school platform · Secured with Firebase Auth & Neon PostgreSQL', style: TextStyle(color: Color(0xFF94A3B8), fontSize: 13)),
                              ],
                            ),
                            Wrap(
                              spacing: 12,
                              runSpacing: 8,
                              children: [
                                _FooterLink(label: 'Privacy Policy', onTap: () => context.go('/privacy-policy')),
                                _FooterLink(label: 'Terms & Conditions', onTap: () => context.go('/terms')),
                                _FooterLink(label: 'Data Deletion', onTap: () => context.go('/data-deletion')),
                                _FooterLink(label: 'Sign in', onTap: () => context.go('/login')),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _HeroStatRow extends StatelessWidget {
  const _HeroStatRow({required this.icon, required this.title, required this.subtitle});
  final IconData icon;
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.white.withValues(alpha: 0.1)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: const Color(0xFF93C5FD), size: 22),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 14)),
                const SizedBox(height: 2),
                Text(subtitle, style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 13, height: 1.4)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _FeatureCard extends StatelessWidget {
  const _FeatureCard({required this.icon, required this.title, required this.body});
  final IconData icon;
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 376,
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(
                  color: KakshaColors.infoBg,
                  borderRadius: BorderRadius.circular(11),
                ),
                child: Icon(icon, color: KakshaColors.blue, size: 22),
              ),
              const SizedBox(height: 14),
              Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: KakshaColors.ink)),
              const SizedBox(height: 6),
              Text(body, style: const TextStyle(fontSize: 13.5, color: KakshaColors.muted, height: 1.5)),
            ],
          ),
        ),
      ),
    );
  }
}

class _FooterLink extends StatelessWidget {
  const _FooterLink({required this.label, required this.onTap});
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return TextButton(
      style: TextButton.styleFrom(foregroundColor: const Color(0xFFE2E8F0)),
      onPressed: onTap,
      child: Text(label),
    );
  }
}

class LegalPageScreen extends StatelessWidget {
  const LegalPageScreen({super.key, required this.session, required this.kind});
  final SessionController session;
  final String kind; // 'privacy' | 'terms' | 'deletion'

  @override
  Widget build(BuildContext context) {
    final hasFamilyHome = session.flavor == PortalFlavor.family;
    final backRoute = hasFamilyHome ? '/' : '/login';
    final backLabel = hasFamilyHome ? 'Back to Homepage' : 'Back to Sign in';

    final (title, subtitle, sections) = switch (kind) {
      'privacy' => (
          'Privacy Policy',
          'How Kaksha ERP collects, isolates, and protects school, faculty, parent, and student data.',
          const [
            (
              '1. Multi-School Data Isolation',
              'Each school operates in an isolated tenant workspace. Students and parents can view only their own linked student records, attendance, homework, published exam results, and permitted fee invoices. Faculty members can access only classes assigned to them. One school cannot inspect, edit, or search data belonging to another school.'
            ),
            (
              '2. Information Stored',
              'Account identifiers (User ID, name, role, institutional email), academic records (class enrollment, daily attendance, exam marks, homework), billing receipts, and optional push notification device tokens (Firebase Cloud Messaging) stored encrypted in PostgreSQL.'
            ),
            (
              '3. Staff Face Attendance Biometrics (When Enabled)',
              'Live camera frames are processed locally on the paired school kiosk agent and are never saved on the ERP server. Only a numeric embedding vector is kept with explicit staff consent and can be deleted by the teacher at any time.'
            ),
            (
              '4. Authentication & Push Alerts',
              'Passwords and password resets are handled via Firebase Authentication. Device FCM tokens are used solely to deliver school notices, absence alerts, published report cards, fee receipts, and half-day leave updates.'
            ),
          ],
        ),
      'terms' => (
          'Terms & Conditions',
          'Rules governing authorized access, institutional accountability, and platform usage across Kaksha ERP.',
          const [
            (
              '1. Authorized Portal Access',
              'Every account belongs strictly to its designated role and portal URL (Platform Owner, School Admin, Faculty, or Student & Parent). Attempting to bypass tenant or portal boundaries is prohibited and logged in the audit trail.'
            ),
            (
              '2. Account Suspension & Moderation',
              'The Platform Administrator reserves the right to suspend any school workspace or individual user account with an explicit audit-logged reason. Suspended users cannot sign in until explicitly resumed by the Platform Administrator.'
            ),
            (
              '3. School Responsibilities',
              'Schools are responsible for onboarding accurate student/guardian/faculty records, obtaining guardian/staff consent where applicable, and managing class teacher or timetable permissions.'
            ),
            (
              '4. Acceptable Use & Password Hygiene',
              'Accounts issued with an initial temporary password must be changed on first sign-in. Sharing credentials across staff or families is prohibited.'
            ),
          ],
        ),
      _ => (
          'Account & Data Deletion',
          'How students, parents, teachers, and schools can request removal or export of personal data.',
          const [
            (
              '1. Push Notification Token Removal',
              'Signing out from any Web or Android portal automatically unregisters your device FCM push token from Kaksha ERP so no further push alerts are delivered to that device.'
            ),
            (
              '2. Self-Service Biometric Face Data Deletion',
              'Teachers whose school uses Staff Face Attendance can permanently delete their stored face embedding directly from Faculty Portal → My Attendance → Remove my face data without affecting historical attendance logs.'
            ),
            (
              '3. Student / Parent / Faculty Account Deactivation & Deletion',
              'Because official school registers, fee receipts, and exam ledgers are institutional records managed by your school, submit a deletion or withdrawal request to your School Administrator (or email your school office). The School Admin can immediately withdraw/deactivate the account and update or purge contact records.'
            ),
            (
              '4. Full School Workspace Offboarding',
              'School administrators wishing to export and delete an entire school tenant workspace can contact Kaksha Platform Support from the school’s registered office email for verified archive export and database removal.'
            ),
          ],
        ),
    };

    return Scaffold(
      backgroundColor: KakshaColors.page,
      body: Column(
        children: [
          Container(
            color: KakshaColors.ink,
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 16),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 960),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    TextButton.icon(
                      style: TextButton.styleFrom(foregroundColor: Colors.white),
                      onPressed: () => context.go(backRoute),
                      icon: const Icon(Icons.arrow_back_rounded, size: 18),
                      label: Text(backLabel),
                    ),
                    Wrap(
                      spacing: 8,
                      children: [
                        _LegalTab(label: 'Privacy', active: kind == 'privacy', onTap: () => context.go('/privacy-policy')),
                        _LegalTab(label: 'Terms', active: kind == 'terms', onTap: () => context.go('/terms')),
                        _LegalTab(label: 'Data Deletion', active: kind == 'deletion', onTap: () => context.go('/data-deletion')),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 32),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 880),
                  child: Card(
                    child: Padding(
                      padding: const EdgeInsets.all(28),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(title, style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: KakshaColors.ink)),
                          const SizedBox(height: 6),
                          Text(subtitle, style: const TextStyle(fontSize: 15, color: KakshaColors.muted, height: 1.5)),
                          const Divider(height: 32),
                          for (final s in sections) ...[
                            Text(s.$1, style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w700, color: KakshaColors.ink)),
                            const SizedBox(height: 6),
                            Text(s.$2, style: const TextStyle(fontSize: 14.5, color: KakshaColors.ink2, height: 1.6)),
                            const SizedBox(height: 20),
                          ],
                          const Divider(height: 24),
                          Wrap(
                            spacing: 12,
                            runSpacing: 8,
                            children: [
                              FilledButton(onPressed: () => context.go('/login'), child: const Text('Go to Sign in')),
                              if (hasFamilyHome)
                                OutlinedButton(onPressed: () => context.go('/'), child: const Text('Back to Homepage')),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _LegalTab extends StatelessWidget {
  const _LegalTab({required this.label, required this.active, required this.onTap});
  final String label;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return TextButton(
      style: TextButton.styleFrom(
        foregroundColor: active ? Colors.white : const Color(0xFF94A3B8),
        backgroundColor: active ? Colors.white.withValues(alpha: 0.14) : Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
      onPressed: onTap,
      child: Text(label),
    );
  }
}
