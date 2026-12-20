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
    return _PortalHomeTemplate(
      session: session,
      portalSubtitle: 'Student & Parent Portal',
      brandIcon: Icons.school_rounded,
      brandGradient: const LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [Color(0xFF0592FB), Color(0xFF1235CD)],
      ),
      heroGradient: const LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [Color(0xFF0F172A), Color(0xFF1E3A8A), Color(0xFF1D4ED8)],
      ),
      accentColor: KakshaColors.blue,
      eyebrow: 'STUDENT & PARENT APP · WEB & ANDROID',
      headline: 'Attendance, timetable, fee slips & report cards in one place.',
      subheadline:
          'Built for daily school clarity on both desktop web and mobile Android. Track subject-wise attendance, view split fee receipts, check homework due dates, and stay alerted in real time.',
      signInCta: session.isSignedIn ? 'Open My Portal' : 'Student / Parent Sign in',
      secondaryCta: 'How your data is protected',
      previewHeader: 'LIVE FAMILY DESK PREVIEW',
      previewRows: const [
        _PreviewHighlight(
          icon: Icons.fact_check_outlined,
          title: 'Subject-Wise Attendance · 94%',
          subtitle: 'Mathematics, Science & English registers updated directly by subject faculty.',
          tag: 'Live',
        ),
        _PreviewHighlight(
          icon: Icons.payments_outlined,
          title: 'Fees & Installment History',
          subtitle: 'Inspect total fee, paid installments, remaining balance & payment dates (view-only).',
          tag: 'Synced',
        ),
        _PreviewHighlight(
          icon: Icons.verified_user_outlined,
          title: 'Strict Parent–Child Pairing',
          subtitle: 'Parents view only their paired children; no other student or school is visible.',
          tag: 'Private',
        ),
      ],
      rolesSectionTitle: 'Designed separately for Students & Parents',
      rolesSectionSubtitle: 'One portal app with strict role permissions tailored to each user.',
      rolesColumns: const [
        _RoleHighlightSpec(
          icon: Icons.school_outlined,
          title: 'For Students',
          badge: 'Admission ID / Email Login',
          points: [
            'Sign in using your school Admission ID or added real email.',
            'Check subject-wise attendance percentage & date history.',
            'View daily timetable, homework deadlines & published results.',
            'Add or update your real recovery email anytime from your portal.',
          ],
        ),
        _RoleHighlightSpec(
          icon: Icons.family_restroom_outlined,
          title: 'For Parents & Guardians',
          badge: 'Paired Children Only',
          points: [
            'Switch smoothly across multiple paired children from one login.',
            'Receive instant FCM push notifications on absence or new notices.',
            'Track full fee invoices and date-wise installment payment slips.',
            'Send leave requests or direct messages to Class Teacher or Office.',
          ],
        ),
      ],
      featuresTitle: 'Everything families check every day',
      featuresSubtitle: 'Fast, responsive layout engineered cleanly for mobile phones, tablets, and desktop browsers.',
      features: const [
        _FeatureSpec(
          icon: Icons.fact_check_outlined,
          title: 'Subject-Wise Attendance',
          body: 'Overall and per-subject attendance percentages plus same-day absent or late notifications.',
        ),
        _FeatureSpec(
          icon: Icons.calendar_view_week_outlined,
          title: 'Weekly Timetable',
          body: 'Period timings, subject schedule, and assigned faculty for your child’s class.',
        ),
        _FeatureSpec(
          icon: Icons.menu_book_outlined,
          title: 'Homework & Tasks',
          body: 'Upcoming homework with clear teacher instructions and due dates.',
        ),
        _FeatureSpec(
          icon: Icons.grading_outlined,
          title: 'Exam Report Cards',
          body: 'Published marks, subject grades, percentage, and pass status across exams.',
        ),
        _FeatureSpec(
          icon: Icons.payments_outlined,
          title: 'Fees & Installment Slips',
          body: 'Transparent view of billed fees, paid slips with dates, and remaining balance (read-only).',
        ),
        _FeatureSpec(
          icon: Icons.forum_outlined,
          title: 'Parent Requests & Alerts',
          body: 'Direct message threads to Class Teacher or School Office plus platform broadcasts.',
        ),
      ],
      stepsTitle: 'Get started in 3 simple steps',
      steps: const [
        _StepSpec(number: '1', title: 'Receive School ID', body: 'Get your Student Admission ID (`STU`) or Guardian Login (`PAR`) and initial password from your school office.'),
        _StepSpec(number: '2', title: 'Sign in & Set Password', body: 'Replace the temporary password at first login. Students can also save a real email for Forgot Password recovery.'),
        _StepSpec(number: '3', title: 'Stay Updated Daily', body: 'View live attendance, homework, fee slips, and report cards across Web or the Kaksha Family Android app.'),
      ],
      faqsTitle: 'Frequently asked questions',
      faqs: const [
        _FaqSpec(
          q: 'How does a student log in if no email was added during admission?',
          a: 'Every student can sign in directly with their School User ID (Admission No + school domain) and password, then add their real email anytime inside the portal.',
        ),
        _FaqSpec(
          q: 'Can parents edit or delete fee payment slips?',
          a: 'No. Fee invoices and installment payment slips are strictly read-only for students and parents and can only be recorded by the school administration.',
        ),
        _FaqSpec(
          q: 'Can one parent view multiple children?',
          a: 'Yes. When paired by the school office, siblings appear in the parent’s child switcher while keeping unrelated students strictly blocked.',
        ),
      ],
      footerNote: 'Student & Parent Portal · Multi-school isolated workspace powered by Firebase Auth & PostgreSQL.',
    );
  }
}

class FacultyHomeScreen extends StatelessWidget {
  const FacultyHomeScreen({super.key, required this.session});
  final SessionController session;

  @override
  Widget build(BuildContext context) {
    return _PortalHomeTemplate(
      session: session,
      portalSubtitle: 'Faculty & Staff Portal',
      brandIcon: Icons.cast_for_education_rounded,
      brandGradient: const LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [Color(0xFF7C3AED), Color(0xFF4C1D95)],
      ),
      heroGradient: const LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [Color(0xFF1E1B4B), Color(0xFF4C1D95), Color(0xFF5B21B6)],
      ),
      accentColor: const Color(0xFF6D28D9),
      eyebrow: 'FACULTY WORKSPACE · WEB & ANDROID',
      headline: 'Mark subject attendance, grades & homework in seconds.',
      subheadline:
          'One focused classroom desk for teachers across desktop browsers and Android phones. View today’s scheduled periods, mark subject-specific attendance, enter exam marks, and reply to parents.',
      signInCta: session.isSignedIn ? 'Open Faculty Desk' : 'Faculty Sign in',
      secondaryCta: 'Privacy & Access Policy',
      previewHeader: 'FACULTY DAILY WORKFLOW PREVIEW',
      previewRows: const [
        _PreviewHighlight(
          icon: Icons.checklist_rtl_rounded,
          title: '1. Class → 2. Assigned Subject Attendance',
          subtitle: 'Pick your class and see only your timetable-assigned subjects (or all subjects if Class Teacher).',
          tag: 'Simple',
        ),
        _PreviewHighlight(
          icon: Icons.fingerprint_rounded,
          title: 'Staff Attendance & Half-Day Requests',
          subtitle: 'Track your daily check-in, request half-day leave, or pair with the school face kiosk.',
          tag: 'Staff',
        ),
        _PreviewHighlight(
          icon: Icons.grading_outlined,
          title: 'Marks Entry & Parent Threads',
          subtitle: 'Enter exam scores for subjects you teach and answer parent queries privately.',
          tag: 'Scoped',
        ),
      ],
      rolesSectionTitle: 'Clear permissions for Subject Faculty & Class Teachers',
      rolesSectionSubtitle: 'No clutter — every teacher sees only the classes, subjects, and messages they own.',
      rolesColumns: const [
        _RoleHighlightSpec(
          icon: Icons.menu_book_rounded,
          title: 'Subject Faculty',
          badge: 'Timetable-Linked Access',
          points: [
            'Automatically see all classes and subjects scheduled to you in the Timetable.',
            'Mark and update attendance strictly for your assigned subjects.',
            'Set class homework with due dates and enter subject exam marks.',
            'Notify absent/late students’ parents automatically via FCM push.',
          ],
        ),
        _RoleHighlightSpec(
          icon: Icons.verified_outlined,
          title: 'Class Teachers & Editors',
          badge: 'Class-Wide Control',
          points: [
            'View and update attendance across all subjects of your assigned class.',
            'Receive private class-teacher parent messages (`class_teacher` threads).',
            'When appointed Timetable Editor, manage period slots across the school.',
            'Help teachers & students reset forgotten passwords when authorized.',
          ],
        ),
      ],
      featuresTitle: 'Everything teachers use from bell to bell',
      featuresSubtitle: 'Designed to stay fast and readable whether on a classroom tablet, phone, or staffroom PC.',
      features: const [
        _FeatureSpec(
          icon: Icons.fact_check_outlined,
          title: 'Subject Attendance Queue',
          body: 'Pending subject registers appear right on Today with 1-tap Present / Absent / Late / Leave controls.',
        ),
        _FeatureSpec(
          icon: Icons.fingerprint_outlined,
          title: 'My Attendance & Leave',
          body: 'Check your daily staff attendance log, request half-day leaves, or run kiosk face check-in.',
        ),
        _FeatureSpec(
          icon: Icons.calendar_view_week_outlined,
          title: 'My Teaching Schedule',
          body: 'Your personal weekly period grid across classes plus instant jump to attendance per period.',
        ),
        _FeatureSpec(
          icon: Icons.grading_outlined,
          title: 'Exams & Marks Sheet',
          body: 'Clean marks entry grid scoped strictly to the classes and subjects you teach.',
        ),
        _FeatureSpec(
          icon: Icons.assignment_outlined,
          title: 'Homework & Assignments',
          body: 'Publish class homework with instant push delivery to students and paired parents.',
        ),
        _FeatureSpec(
          icon: Icons.forum_outlined,
          title: 'Parent Conversations & Notices',
          body: 'Read school & platform notices and reply securely to parent messages for your class.',
        ),
      ],
      stepsTitle: 'Daily classroom workflow',
      steps: const [
        _StepSpec(number: '1', title: 'Sign in with Employee ID or Email', body: 'Use your institutional teacher login (`EMP@school` or email) issued by your School Admin.'),
        _StepSpec(number: '2', title: 'Open Today’s Checklist', body: 'See your scheduled periods, pending subject attendance registers, and open marks sheets immediately.'),
        _StepSpec(number: '3', title: 'Save & Notify Automatically', body: 'Recorded attendance and homework automatically sync to student & paired parent portals.'),
      ],
      faqsTitle: 'Faculty access FAQ',
      faqs: const [
        _FaqSpec(
          q: 'What happens to attendance data if my subject faculty changes?',
          a: 'All previously saved subject attendance stays intact in the school ledger and transfers immediately to the newly assigned teacher’s portal.',
        ),
        _FaqSpec(
          q: 'Can I update attendance for another teacher’s subject?',
          a: 'Only the faculty assigned to that subject in the class, the appointed Class Teacher of that class, or the School Admin can update that register.',
        ),
        _FaqSpec(
          q: 'How do I reset my forgotten password?',
          a: 'Click Forgot your password on the Sign in screen to receive a Firebase reset link on your registered email, or ask your School Office.',
        ),
      ],
      footerNote: 'Faculty & Staff Workspace · Role-verified access powered by Firebase Auth & PostgreSQL.',
    );
  }
}

class _PortalHomeTemplate extends StatelessWidget {
  const _PortalHomeTemplate({
    required this.session,
    required this.portalSubtitle,
    required this.brandIcon,
    required this.brandGradient,
    required this.heroGradient,
    required this.accentColor,
    required this.eyebrow,
    required this.headline,
    required this.subheadline,
    required this.signInCta,
    required this.secondaryCta,
    required this.previewHeader,
    required this.previewRows,
    required this.rolesSectionTitle,
    required this.rolesSectionSubtitle,
    required this.rolesColumns,
    required this.featuresTitle,
    required this.featuresSubtitle,
    required this.features,
    required this.stepsTitle,
    required this.steps,
    required this.faqsTitle,
    required this.faqs,
    required this.footerNote,
  });

  final SessionController session;
  final String portalSubtitle;
  final IconData brandIcon;
  final Gradient brandGradient;
  final Gradient heroGradient;
  final Color accentColor;
  final String eyebrow;
  final String headline;
  final String subheadline;
  final String signInCta;
  final String secondaryCta;
  final String previewHeader;
  final List<_PreviewHighlight> previewRows;
  final String rolesSectionTitle;
  final String rolesSectionSubtitle;
  final List<_RoleHighlightSpec> rolesColumns;
  final String featuresTitle;
  final String featuresSubtitle;
  final List<_FeatureSpec> features;
  final String stepsTitle;
  final List<_StepSpec> steps;
  final String faqsTitle;
  final List<_FaqSpec> faqs;
  final String footerNote;

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final wide = width >= 900;
    final compact = width < 520;
    final hPad = wide ? 40.0 : (compact ? 16.0 : 24.0);

    return Scaffold(
      backgroundColor: KakshaColors.page,
      body: SafeArea(
        child: Column(
          children: [
            // Responsive Sticky Top Bar (Desktop Links OR Mobile Overflow Menu)
            Container(
              decoration: const BoxDecoration(
                color: KakshaColors.surface,
                border: Border(bottom: BorderSide(color: KakshaColors.rule)),
              ),
              padding: EdgeInsets.symmetric(horizontal: hPad, vertical: compact ? 10 : 14),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 1180),
                  child: Row(
                    children: [
                      Container(
                        width: compact ? 34 : 38,
                        height: compact ? 34 : 38,
                        decoration: BoxDecoration(
                          gradient: brandGradient,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Icon(brandIcon, color: Colors.white, size: compact ? 19 : 22),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Text(
                              AppConfig.productName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(fontSize: 16.5, fontWeight: FontWeight.w800, color: KakshaColors.ink),
                            ),
                            Text(
                              portalSubtitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 12, color: KakshaColors.muted, fontWeight: FontWeight.w500),
                            ),
                          ],
                        ),
                      ),
                      if (wide) ...[
                        TextButton(onPressed: () => context.go('/privacy-policy'), child: const Text('Privacy Policy')),
                        TextButton(onPressed: () => context.go('/terms'), child: const Text('Terms')),
                        TextButton(onPressed: () => context.go('/data-deletion'), child: const Text('Data Deletion')),
                        const SizedBox(width: 6),
                      ] else
                        PopupMenuButton<String>(
                          tooltip: 'Portal links',
                          icon: const Icon(Icons.menu_rounded, color: KakshaColors.ink),
                          onSelected: (route) => context.go(route),
                          itemBuilder: (_) => const [
                            PopupMenuItem(value: '/privacy-policy', child: Text('Privacy Policy')),
                            PopupMenuItem(value: '/terms', child: Text('Terms & Conditions')),
                            PopupMenuItem(value: '/data-deletion', child: Text('Data Deletion')),
                            PopupMenuItem(value: '/login', child: Text('Sign in')),
                          ],
                        ),
                      FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: accentColor,
                          padding: EdgeInsets.symmetric(horizontal: compact ? 12 : 16, vertical: compact ? 10 : 12),
                        ),
                        onPressed: () => context.go('/login'),
                        icon: const Icon(Icons.login_rounded, size: 16),
                        label: Text(compact ? 'Sign in' : signInCta),
                      ),
                    ],
                  ),
                ),
              ),
            ),

            // Full End-to-End Scrollable Content
            Expanded(
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // 1. Hero Section
                    Container(
                      decoration: BoxDecoration(gradient: heroGradient),
                      padding: EdgeInsets.symmetric(horizontal: hPad, vertical: wide ? 60 : (compact ? 28 : 40)),
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 1180),
                          child: LayoutBuilder(
                            builder: (context, constraints) {
                              final split = constraints.maxWidth >= 820;
                              final heroCopy = Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                                    decoration: BoxDecoration(
                                      color: Colors.white.withValues(alpha: 0.14),
                                      borderRadius: BorderRadius.circular(999),
                                      border: Border.all(color: Colors.white.withValues(alpha: 0.22)),
                                    ),
                                    child: Text(
                                      eyebrow,
                                      style: const TextStyle(color: Color(0xFFE0E7FF), fontSize: 11.5, fontWeight: FontWeight.w700, letterSpacing: 0.7),
                                    ),
                                  ),
                                  const SizedBox(height: 16),
                                  Text(
                                    headline,
                                    style: TextStyle(
                                      color: Colors.white,
                                      fontSize: wide ? 40 : (compact ? 26 : 32),
                                      fontWeight: FontWeight.w800,
                                      height: 1.15,
                                      letterSpacing: -0.5,
                                    ),
                                  ),
                                  const SizedBox(height: 14),
                                  Text(
                                    subheadline,
                                    style: TextStyle(color: const Color(0xFFE2E8F0), fontSize: compact ? 14.5 : 15.5, height: 1.55),
                                  ),
                                  const SizedBox(height: 24),
                                  Wrap(
                                    spacing: 12,
                                    runSpacing: 10,
                                    children: [
                                      FilledButton.icon(
                                        style: FilledButton.styleFrom(
                                          backgroundColor: Colors.white,
                                          foregroundColor: KakshaColors.ink,
                                          padding: EdgeInsets.symmetric(horizontal: compact ? 18 : 22, vertical: 14),
                                        ),
                                        onPressed: () => context.go('/login'),
                                        icon: const Icon(Icons.arrow_forward_rounded, size: 18),
                                        label: Text(signInCta),
                                      ),
                                      OutlinedButton(
                                        style: OutlinedButton.styleFrom(
                                          foregroundColor: Colors.white,
                                          backgroundColor: Colors.white.withValues(alpha: 0.1),
                                          side: BorderSide(color: Colors.white.withValues(alpha: 0.28)),
                                          padding: EdgeInsets.symmetric(horizontal: compact ? 16 : 20, vertical: 14),
                                        ),
                                        onPressed: () => context.go('/privacy-policy'),
                                        child: Text(secondaryCta),
                                      ),
                                    ],
                                  ),
                                ],
                              );

                              final heroPreview = Container(
                                padding: EdgeInsets.all(compact ? 14 : 20),
                                decoration: BoxDecoration(
                                  color: Colors.white.withValues(alpha: 0.09),
                                  borderRadius: BorderRadius.circular(18),
                                  border: Border.all(color: Colors.white.withValues(alpha: 0.18)),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.stretch,
                                  children: [
                                    Text(
                                      previewHeader,
                                      style: const TextStyle(color: Color(0xFFBFDBFE), fontSize: 11, fontWeight: FontWeight.w700, letterSpacing: 0.8),
                                    ),
                                    const SizedBox(height: 12),
                                    for (var i = 0; i < previewRows.length; i++) ...[
                                      if (i > 0) const SizedBox(height: 10),
                                      previewRows[i],
                                    ],
                                  ],
                                ),
                              );

                              if (split) {
                                return Row(
                                  crossAxisAlignment: CrossAxisAlignment.center,
                                  children: [
                                    Expanded(flex: 6, child: heroCopy),
                                    const SizedBox(width: 36),
                                    Expanded(flex: 5, child: heroPreview),
                                  ],
                                );
                              }
                              return Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [heroCopy, const SizedBox(height: 24), heroPreview],
                              );
                            },
                          ),
                        ),
                      ),
                    ),

                    // 2. Role Scope Comparison Cards (2-col desktop / 1-col mobile)
                    Container(
                      color: KakshaColors.surface,
                      padding: EdgeInsets.symmetric(horizontal: hPad, vertical: compact ? 28 : 42),
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 1180),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(rolesSectionTitle, style: TextStyle(fontSize: compact ? 20 : 24, fontWeight: FontWeight.w800, color: KakshaColors.ink)),
                              const SizedBox(height: 6),
                              Text(rolesSectionSubtitle, style: const TextStyle(color: KakshaColors.muted, fontSize: 14.5)),
                              const SizedBox(height: 20),
                              _ResponsiveCardGrid(
                                desktopCols: 2,
                                tabletCols: 2,
                                mobileCols: 1,
                                children: [
                                  for (final r in rolesColumns) _RoleCard(spec: r, accent: accentColor),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),

                    // 3. Complete Features Grid (3-col desktop / 2-col tablet / 1-col mobile)
                    Padding(
                      padding: EdgeInsets.symmetric(horizontal: hPad, vertical: compact ? 28 : 44),
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 1180),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(featuresTitle, style: TextStyle(fontSize: compact ? 20 : 24, fontWeight: FontWeight.w800, color: KakshaColors.ink)),
                              const SizedBox(height: 6),
                              Text(featuresSubtitle, style: const TextStyle(color: KakshaColors.muted, fontSize: 14.5)),
                              const SizedBox(height: 22),
                              _ResponsiveCardGrid(
                                desktopCols: 3,
                                tabletCols: 2,
                                mobileCols: 1,
                                children: [
                                  for (final f in features) _FeatureCard(spec: f, accent: accentColor),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),

                    // 4. How It Works (3-step flow)
                    Container(
                      color: KakshaColors.surface,
                      padding: EdgeInsets.symmetric(horizontal: hPad, vertical: compact ? 28 : 42),
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 1180),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(stepsTitle, style: TextStyle(fontSize: compact ? 20 : 24, fontWeight: FontWeight.w800, color: KakshaColors.ink)),
                              const SizedBox(height: 18),
                              _ResponsiveCardGrid(
                                desktopCols: 3,
                                tabletCols: 2,
                                mobileCols: 1,
                                children: [
                                  for (final st in steps) _StepCard(spec: st, accent: accentColor),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),

                    // 5. FAQ + Bottom CTA Band
                    Padding(
                      padding: EdgeInsets.symmetric(horizontal: hPad, vertical: compact ? 28 : 44),
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 1180),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Text(faqsTitle, style: TextStyle(fontSize: compact ? 20 : 24, fontWeight: FontWeight.w800, color: KakshaColors.ink)),
                              const SizedBox(height: 16),
                              _ResponsiveCardGrid(
                                desktopCols: 3,
                                tabletCols: 2,
                                mobileCols: 1,
                                children: [
                                  for (final faq in faqs) _FaqCard(spec: faq),
                                ],
                              ),
                              const SizedBox(height: 28),
                              Container(
                                padding: EdgeInsets.all(compact ? 20 : 28),
                                decoration: BoxDecoration(
                                  gradient: heroGradient,
                                  borderRadius: BorderRadius.circular(18),
                                ),
                                child: Wrap(
                                  spacing: 16,
                                  runSpacing: 14,
                                  alignment: WrapAlignment.spaceBetween,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    ConstrainedBox(
                                      constraints: const BoxConstraints(maxWidth: 620),
                                      child: const Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text('Ready to open your school workspace?', style: TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800)),
                                          SizedBox(height: 4),
                                          Text('Sign in with your User ID or registered email on Web or Android.', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 14)),
                                        ],
                                      ),
                                    ),
                                    FilledButton.icon(
                                      style: FilledButton.styleFrom(
                                        backgroundColor: Colors.white,
                                        foregroundColor: KakshaColors.ink,
                                        padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 14),
                                      ),
                                      onPressed: () => context.go('/login'),
                                      icon: const Icon(Icons.login_rounded, size: 18),
                                      label: Text(signInCta),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),

                    // 6. Complete Footer
                    Container(
                      color: KakshaColors.ink,
                      padding: EdgeInsets.symmetric(horizontal: hPad, vertical: 32),
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 1180),
                          child: Wrap(
                            spacing: 24,
                            runSpacing: 16,
                            alignment: WrapAlignment.spaceBetween,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              ConstrainedBox(
                                constraints: const BoxConstraints(maxWidth: 520),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text('${AppConfig.productName} · $portalSubtitle', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 15.5)),
                                    const SizedBox(height: 4),
                                    Text(footerNote, style: const TextStyle(color: Color(0xFF94A3B8), fontSize: 13)),
                                  ],
                                ),
                              ),
                              Wrap(
                                spacing: 8,
                                runSpacing: 6,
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
      ),
    );
  }
}

class _ResponsiveCardGrid extends StatelessWidget {
  const _ResponsiveCardGrid({
    required this.children,
    required this.desktopCols,
    required this.tabletCols,
    required this.mobileCols,
  });

  final List<Widget> children;
  final int desktopCols;
  final int tabletCols;
  final int mobileCols;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final w = constraints.maxWidth;
        final cols = w >= 960 ? desktopCols : (w >= 620 ? tabletCols : mobileCols);
        const gap = 16.0;
        final itemW = (w - gap * (cols - 1)) / cols;
        return Wrap(
          spacing: gap,
          runSpacing: gap,
          children: [
            for (final child in children)
              SizedBox(width: itemW, child: child),
          ],
        );
      },
    );
  }
}

class _PreviewHighlight extends StatelessWidget {
  const _PreviewHighlight({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.tag,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final String tag;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.white.withValues(alpha: 0.14)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: const Color(0xFFBFDBFE), size: 22),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(child: Text(title, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 13.5))),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                      decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(999)),
                      child: Text(tag, style: const TextStyle(color: Colors.white, fontSize: 10.5, fontWeight: FontWeight.w700)),
                    ),
                  ],
                ),
                const SizedBox(height: 3),
                Text(subtitle, style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12.5, height: 1.4)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _RoleHighlightSpec {
  const _RoleHighlightSpec({required this.icon, required this.title, required this.badge, required this.points});
  final IconData icon;
  final String title;
  final String badge;
  final List<String> points;
}

class _RoleCard extends StatelessWidget {
  const _RoleCard({required this.spec, required this.accent});
  final _RoleHighlightSpec spec;
  final Color accent;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: KakshaColors.page,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: KakshaColors.rule),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(color: accent.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(10)),
                child: Icon(spec.icon, color: accent, size: 22),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(spec.title, style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w800, color: KakshaColors.ink)),
                    Text(spec.badge, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: accent)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          for (final p in spec.points)
            Padding(
              padding: const EdgeInsets.only(bottom: 7),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.check_circle_outline, size: 16, color: accent),
                  const SizedBox(width: 8),
                  Expanded(child: Text(p, style: const TextStyle(fontSize: 13.5, color: KakshaColors.ink2, height: 1.4))),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _FeatureSpec {
  const _FeatureSpec({required this.icon, required this.title, required this.body});
  final IconData icon;
  final String title;
  final String body;
}

class _FeatureCard extends StatelessWidget {
  const _FeatureCard({required this.spec, required this.accent});
  final _FeatureSpec spec;
  final Color accent;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 42,
              height: 42,
              decoration: BoxDecoration(
                color: accent.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(11),
              ),
              child: Icon(spec.icon, color: accent, size: 22),
            ),
            const SizedBox(height: 14),
            Text(spec.title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: KakshaColors.ink)),
            const SizedBox(height: 6),
            Text(spec.body, style: const TextStyle(fontSize: 13.5, color: KakshaColors.muted, height: 1.5)),
          ],
        ),
      ),
    );
  }
}

class _StepSpec {
  const _StepSpec({required this.number, required this.title, required this.body});
  final String number;
  final String title;
  final String body;
}

class _StepCard extends StatelessWidget {
  const _StepCard({required this.spec, required this.accent});
  final _StepSpec spec;
  final Color accent;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: KakshaColors.page,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: KakshaColors.rule),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 30,
            height: 30,
            decoration: BoxDecoration(color: accent, borderRadius: BorderRadius.circular(8)),
            alignment: Alignment.center,
            child: Text(spec.number, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 14)),
          ),
          const SizedBox(height: 12),
          Text(spec.title, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700, color: KakshaColors.ink)),
          const SizedBox(height: 6),
          Text(spec.body, style: const TextStyle(fontSize: 13.5, color: KakshaColors.muted, height: 1.45)),
        ],
      ),
    );
  }
}

class _FaqSpec {
  const _FaqSpec({required this.q, required this.a});
  final String q;
  final String a;
}

class _FaqCard extends StatelessWidget {
  const _FaqCard({required this.spec});
  final _FaqSpec spec;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(spec.q, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700, color: KakshaColors.ink)),
            const SizedBox(height: 6),
            Text(spec.a, style: const TextStyle(fontSize: 13.5, color: KakshaColors.muted, height: 1.5)),
          ],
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
    final hasPublicHome = session.flavor == PortalFlavor.family || session.flavor == PortalFlavor.faculty;
    final backRoute = hasPublicHome ? '/' : '/login';
    final backLabel = hasPublicHome ? 'Back to Homepage' : 'Back to Sign in';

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
              'Account identifiers (User ID, name, role, institutional email), academic records (class enrollment, subject-wise attendance, exam marks, homework), billing receipts, and optional push notification device tokens (Firebase Cloud Messaging) stored in PostgreSQL.'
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
      body: SafeArea(
        child: Column(
          children: [
            Container(
              color: KakshaColors.ink,
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 960),
                  child: Wrap(
                    spacing: 12,
                    runSpacing: 8,
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      TextButton.icon(
                        style: TextButton.styleFrom(foregroundColor: Colors.white),
                        onPressed: () => context.go(backRoute),
                        icon: const Icon(Icons.arrow_back_rounded, size: 18),
                        label: Text(backLabel),
                      ),
                      Wrap(
                        spacing: 6,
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
                padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 28),
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 880),
                    child: Card(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(title, style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800, color: KakshaColors.ink)),
                            const SizedBox(height: 6),
                            Text(subtitle, style: const TextStyle(fontSize: 14.5, color: KakshaColors.muted, height: 1.5)),
                            const Divider(height: 28),
                            for (final s in sections) ...[
                              Text(s.$1, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: KakshaColors.ink)),
                              const SizedBox(height: 6),
                              Text(s.$2, style: const TextStyle(fontSize: 14, color: KakshaColors.ink2, height: 1.6)),
                              const SizedBox(height: 18),
                            ],
                            const Divider(height: 24),
                            Wrap(
                              spacing: 12,
                              runSpacing: 8,
                              children: [
                                FilledButton(onPressed: () => context.go('/login'), child: const Text('Go to Sign in')),
                                if (hasPublicHome)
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
