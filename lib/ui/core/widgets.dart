import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/csv_download.dart';
import '../../core/csv_util.dart';
import '../../core/portal_flavor.dart';
import '../../core/theme.dart';
import '../../core/toast.dart';
import '../../data/services/api_client.dart';

const int kSchoolLogoMaxBytes = 1000000;
const int _kSchoolLogoMaxDataUrlChars = 1400000;

/// Validates and encodes a picked PNG/JPEG/WebP file as a compact data URL.
String encodeSchoolLogo(Uint8List bytes) {
  if (bytes.isEmpty) throw const FormatException('The selected logo file is empty.');
  if (bytes.length > kSchoolLogoMaxBytes) throw const FormatException('Choose a school logo under 1 MB.');
  String? mime;
  if (bytes.length >= 8 &&
      bytes[0] == 0x89 &&
      bytes[1] == 0x50 &&
      bytes[2] == 0x4e &&
      bytes[3] == 0x47 &&
      bytes[4] == 0x0d &&
      bytes[5] == 0x0a &&
      bytes[6] == 0x1a &&
      bytes[7] == 0x0a) {
    mime = 'image/png';
  } else if (bytes.length >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff) {
    mime = 'image/jpeg';
  } else if (bytes.length >= 12 &&
      String.fromCharCodes(bytes.sublist(0, 4)) == 'RIFF' &&
      String.fromCharCodes(bytes.sublist(8, 12)) == 'WEBP') {
    mime = 'image/webp';
  }
  if (mime == null) throw const FormatException('Choose a PNG, JPEG or WebP logo image.');
  return 'data:$mime;base64,${base64Encode(bytes)}';
}

Uint8List? decodeSchoolLogo(String? value) {
  final raw = (value ?? '').trim();
  if (raw.isEmpty || raw.length > _kSchoolLogoMaxDataUrlChars) return null;
  final marker = raw.indexOf(';base64,');
  if (!raw.startsWith('data:image/') || marker < 0) return null;
  final mime = raw.substring('data:image/'.length, marker);
  if (mime != 'png' && mime != 'jpeg' && mime != 'webp') return null;
  try {
    final bytes = base64Decode(raw.substring(marker + ';base64,'.length));
    if (bytes.isEmpty || bytes.length > kSchoolLogoMaxBytes) return null;
    return bytes;
  } on FormatException {
    return null;
  }
}

/// Renders the portal's dedicated app icon asset with a crisp fallback badge.
class PortalAppIcon extends StatelessWidget {
  const PortalAppIcon({
    super.key,
    required this.flavor,
    this.size = 38,
    this.radius = 10,
    this.fallbackIcon = Icons.school_rounded,
    this.fallbackGradient = KakshaColors.accentGradient,
  });

  final PortalFlavor flavor;
  final double size;
  final double radius;
  final IconData fallbackIcon;
  final Gradient fallbackGradient;

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(radius),
      child: Image.asset(
        flavor.iconAssetPath,
        width: size,
        height: size,
        fit: BoxFit.cover,
        errorBuilder: (_, _, _) => Container(
          width: size,
          height: size,
          decoration: BoxDecoration(
            gradient: fallbackGradient,
            borderRadius: BorderRadius.circular(radius),
          ),
          child: Icon(fallbackIcon, color: Colors.white, size: size * 0.54),
        ),
      ),
    );
  }
}

/// Renders a school logo data URL with a neutral fallback when none is set yet.
class SchoolLogo extends StatelessWidget {
  const SchoolLogo({super.key, this.logo, this.size = 48, this.borderRadius = 8});

  final String? logo;
  final double size;
  final double borderRadius;

  @override
  Widget build(BuildContext context) {
    final bytes = decodeSchoolLogo(logo);
    final fallback = Icon(Icons.school_outlined, size: size * 0.52, color: KakshaColors.muted);
    return Container(
      width: size,
      height: size,
      padding: const EdgeInsets.all(4),
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: KakshaColors.rule),
        borderRadius: BorderRadius.circular(borderRadius),
      ),
      child: bytes == null
          ? fallback
          : Image.memory(
              bytes,
              fit: BoxFit.contain,
              gaplessPlayback: true,
              semanticLabel: 'School logo',
              errorBuilder: (_, _, _) => fallback,
            ),
    );
  }
}

class CompactSelect extends StatelessWidget {
  const CompactSelect({
    super.key,
    required this.value,
    required this.items,
    required this.onChanged,
    this.labelText,
    this.width,
    this.fieldKey,
  });

  final String? value;
  final List<DropdownMenuItem<String>> items;
  final ValueChanged<String?> onChanged;
  final String? labelText;
  final double? width;
  final Key? fieldKey;

  @override
  Widget build(BuildContext context) {
    final seen = <String?>{};
    final safeItems = <DropdownMenuItem<String>>[];
    for (final item in items) {
      if (!seen.add(item.value)) continue;
      safeItems.add(
        DropdownMenuItem<String>(
          value: item.value,
          enabled: item.enabled,
          child: DefaultTextStyle.merge(
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            child: item.child,
          ),
        ),
      );
    }
    final safeValue = safeItems.any((i) => i.value == value) ? value : null;

    final field = DropdownButtonFormField<String>(
      key: fieldKey,
      initialValue: safeValue,
      isExpanded: true,
      decoration: labelText != null ? InputDecoration(labelText: labelText) : const InputDecoration(),
      items: safeItems,
      onChanged: onChanged,
    );

    if (width != null) {
      return SizedBox(width: width, child: field);
    }
    return field;
  }
}

class HeroBanner extends StatelessWidget {
  const HeroBanner({
    super.key,
    required this.eyebrow,
    required this.title,
    required this.subtitle,
    this.actions = const [],
  });

  final String eyebrow;
  final String title;
  final String subtitle;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 18),
      padding: const EdgeInsets.all(22),
      decoration: BoxDecoration(
        gradient: KakshaColors.heroGradient,
        borderRadius: BorderRadius.circular(16),
        boxShadow: const [
          BoxShadow(color: Color(0x160F172A), blurRadius: 18, offset: Offset(0, 6)),
        ],
      ),
      child: Wrap(
        spacing: 16,
        runSpacing: 14,
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  eyebrow.toUpperCase(),
                  style: const TextStyle(
                    color: Color(0xFF93C5FD),
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 1.0,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  title,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 23,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.3,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  subtitle,
                  style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 13.5),
                ),
              ],
            ),
          ),
          if (actions.isNotEmpty) Wrap(spacing: 10, runSpacing: 8, children: actions),
        ],
      ),
    );
  }
}

class PageHeader extends StatelessWidget {
  const PageHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.backLabel,
    this.onBack,
    this.actions = const [],
  });

  final String title;
  final String? subtitle;
  final String? backLabel;
  final VoidCallback? onBack;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Wrap(
        spacing: 16,
        runSpacing: 12,
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.start,
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (backLabel != null && onBack != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: InkWell(
                      onTap: onBack,
                      child: Text(
                        '← Back to $backLabel',
                        style: const TextStyle(
                          color: KakshaColors.blue,
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          decoration: TextDecoration.underline,
                        ),
                      ),
                    ),
                  ),
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 24,
                    fontWeight: FontWeight.w800,
                    color: KakshaColors.ink,
                    letterSpacing: -0.4,
                    height: 1.2,
                  ),
                ),
                if (subtitle != null && subtitle!.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      subtitle!,
                      style: const TextStyle(color: KakshaColors.muted, fontSize: 14),
                    ),
                  ),
              ],
            ),
          ),
          if (actions.isNotEmpty)
            Wrap(spacing: 8, runSpacing: 8, children: actions),
        ],
      ),
    );
  }
}

class PanelCard extends StatelessWidget {
  const PanelCard({
    super.key,
    this.title,
    this.actions = const [],
    required this.child,
    this.flush = false,
  });

  final String? title;
  final List<Widget> actions;
  final Widget child;
  final bool flush;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: KakshaColors.surface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: KakshaColors.rule),
        boxShadow: const [
          BoxShadow(color: Color(0x0A0F172A), blurRadius: 14, offset: Offset(0, 4)),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (title != null || actions.isNotEmpty)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 13),
                decoration: const BoxDecoration(
                  color: KakshaColors.surfaceSoft,
                  border: Border(bottom: BorderSide(color: KakshaColors.ruleSoft)),
                ),
                child: Wrap(
                  spacing: 12,
                  runSpacing: 8,
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (title != null)
                      Text(
                        title!,
                        style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700, color: KakshaColors.ink),
                      ),
                    if (actions.isNotEmpty) Wrap(spacing: 8, runSpacing: 8, children: actions),
                  ],
                ),
              ),
            Padding(
              padding: flush ? EdgeInsets.zero : const EdgeInsets.all(18),
              child: child,
            ),
          ],
        ),
      ),
    );
  }
}

class FactItem {
  const FactItem({required this.label, required this.value, this.note, this.onTap});
  final String label;
  final String value;
  final String? note;
  final VoidCallback? onTap;
}

class FactGrid extends StatelessWidget {
  const FactGrid({super.key, required this.items, this.inset = false});
  final List<FactItem> items;
  final bool inset;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: inset
          ? null
          : BoxDecoration(
              color: KakshaColors.surface,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: KakshaColors.rule),
              boxShadow: const [
                BoxShadow(color: Color(0x080F172A), blurRadius: 12, offset: Offset(0, 3)),
              ],
            ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final cols = constraints.maxWidth > 720
              ? items.length.clamp(1, 5)
              : constraints.maxWidth > 420
                  ? 2
                  : 1;
          final cellWidth = constraints.maxWidth / cols;
          return Wrap(
            children: [
              for (var i = 0; i < items.length; i++)
                SizedBox(
                  width: cellWidth,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(12),
                    onTap: items[i].onTap,
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 15),
                      decoration: BoxDecoration(
                        border: Border(
                          right: (i + 1) % cols != 0
                              ? const BorderSide(color: KakshaColors.ruleSoft)
                              : BorderSide.none,
                          bottom: i < items.length - cols
                              ? const BorderSide(color: KakshaColors.ruleSoft)
                              : BorderSide.none,
                        ),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(items[i].label, style: const TextStyle(color: KakshaColors.muted, fontSize: 12.5, fontWeight: FontWeight.w600)),
                          const SizedBox(height: 5),
                          Text(
                            items[i].value,
                            style: TextStyle(
                              fontSize: 23,
                              fontWeight: FontWeight.w800,
                              letterSpacing: -0.4,
                              color: items[i].onTap != null ? KakshaColors.blue : KakshaColors.ink,
                            ),
                          ),
                          if (items[i].note != null && items[i].note!.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(top: 3),
                              child: Text(items[i].note!, style: const TextStyle(color: KakshaColors.muted, fontSize: 12)),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

class DetailList extends StatelessWidget {
  const DetailList({super.key, required this.items});
  final List<(String, String)> items;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        for (final (k, v) in items)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: 150,
                  child: Text(k, style: const TextStyle(color: KakshaColors.muted, fontSize: 14)),
                ),
                Expanded(
                  child: Text(
                    v.isEmpty ? '—' : v,
                    style: const TextStyle(color: KakshaColors.ink, fontSize: 14),
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

enum BadgeTone { ok, bad, warn, info, quiet }

class StatusBadge extends StatelessWidget {
  const StatusBadge({super.key, required this.value, this.toneOverride, this.labelOverride});
  final String value;
  final BadgeTone? toneOverride;
  final String? labelOverride;

  static (BadgeTone, String) _meta(String v) => switch (v) {
        'active' => (BadgeTone.ok, 'Active'),
        'suspended' => (BadgeTone.bad, 'Suspended'),
        'trial' => (BadgeTone.info, 'Trial'),
        'past_due' => (BadgeTone.warn, 'Payment overdue'),
        'cancelled' => (BadgeTone.quiet, 'Cancelled'),
        'enrolled' => (BadgeTone.ok, 'Enrolled'),
        'withdrawn' => (BadgeTone.quiet, 'Withdrawn'),
        'left' => (BadgeTone.quiet, 'Left'),
        'applied' => (BadgeTone.info, 'Waiting for decision'),
        'accepted' => (BadgeTone.ok, 'Accepted'),
        'rejected' => (BadgeTone.quiet, 'Not accepted'),
        'paid' => (BadgeTone.ok, 'Paid'),
        'partial' => (BadgeTone.warn, 'Part paid'),
        'overdue' => (BadgeTone.bad, 'Overdue'),
        'due' => (BadgeTone.info, 'Due'),
        'void' => (BadgeTone.quiet, 'Void'),
        'scheduled' => (BadgeTone.info, 'Scheduled'),
        'marks_entry' => (BadgeTone.warn, 'Marks being entered'),
        'published' => (BadgeTone.ok, 'Results published'),
        'present' => (BadgeTone.ok, 'Present'),
        'absent' => (BadgeTone.bad, 'Absent'),
        'late' => (BadgeTone.warn, 'Late'),
        'leave' => (BadgeTone.quiet, 'On leave'),
        'half_day' => (BadgeTone.info, 'Half day'),
        'early_leave' => (BadgeTone.warn, 'Left early'),
        'pending' => (BadgeTone.warn, 'Waiting for approval'),
        'approved' => (BadgeTone.ok, 'Approved'),
        'open' => (BadgeTone.info, 'Open'),
        'closed' => (BadgeTone.quiet, 'Closed'),
        'holiday' => (BadgeTone.quiet, 'Holiday'),
        'event' => (BadgeTone.info, 'Event'),
        'exam' => (BadgeTone.warn, 'Exam'),
        'deadline' => (BadgeTone.warn, 'Deadline'),
        _ => (BadgeTone.quiet, v),
      };

  @override
  Widget build(BuildContext context) {
    final (t, text) = _meta(value);
    final tone = toneOverride ?? t;
    final label = labelOverride ?? text;
    final (bg, fg) = switch (tone) {
      BadgeTone.ok => (KakshaColors.okBg, KakshaColors.ok),
      BadgeTone.bad => (KakshaColors.badBg, KakshaColors.bad),
      BadgeTone.warn => (KakshaColors.warnBg, KakshaColors.warn),
      BadgeTone.info => (KakshaColors.infoBg, KakshaColors.info),
      BadgeTone.quiet => (KakshaColors.quietBg, KakshaColors.quietFg),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(999)),
      child: Text(label, style: TextStyle(color: fg, fontSize: 12, fontWeight: FontWeight.w700)),
    );
  }
}

class CalloutBanner extends StatelessWidget {
  const CalloutBanner({
    super.key,
    this.title,
    required this.message,
    this.tone = BadgeTone.info,
    this.child,
  });
  final String? title;
  final String message;
  final BadgeTone tone;
  final Widget? child;

  @override
  Widget build(BuildContext context) {
    final (border, bg) = switch (tone) {
      BadgeTone.warn => (const Color(0xFFC79100), const Color(0xFFFFFAF0)),
      BadgeTone.bad => (KakshaColors.bad, const Color(0xFFFFF8F7)),
      _ => (KakshaColors.blue, KakshaColors.surface),
    };
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: KakshaColors.rule),
      ),
      foregroundDecoration: BoxDecoration(
        borderRadius: BorderRadius.circular(4),
        border: Border(left: BorderSide(color: border, width: 4)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (title != null && title!.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Text(title!, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14, color: KakshaColors.ink)),
            ),
          if (message.isNotEmpty) Text(message, style: const TextStyle(fontSize: 13.5, color: KakshaColors.ink2)),
          if (child != null) Padding(padding: const EdgeInsets.only(top: 8), child: child!),
        ],
      ),
    );
  }
}

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.title, this.subtitle, this.action});
  final String title;
  final String? subtitle;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 28),
      child: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(title, textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15, color: KakshaColors.ink)),
            if (subtitle != null && subtitle!.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(subtitle!, textAlign: TextAlign.center, style: const TextStyle(color: KakshaColors.muted, fontSize: 13.5)),
              ),
            if (action != null) Padding(padding: const EdgeInsets.only(top: 12), child: action!),
          ],
        ),
      ),
    );
  }
}

class SkeletonShimmer extends StatefulWidget {
  const SkeletonShimmer({super.key, required this.child});
  final Widget child;

  @override
  State<SkeletonShimmer> createState() => _SkeletonShimmerState();
}

class _SkeletonShimmerState extends State<SkeletonShimmer> with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1150),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final disableAnimations = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    if (disableAnimations) {
      if (_ctrl.isAnimating) _ctrl.stop();
    } else if (!_ctrl.isAnimating) {
      _ctrl.repeat();
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return RepaintBoundary(
      child: AnimatedBuilder(
        animation: _ctrl,
        builder: (context, child) {
          final t = _ctrl.value;
          final alpha = 0.52 + 0.48 * (1 - ((t - 0.5).abs() * 2));
          return Opacity(opacity: alpha.clamp(0.45, 1.0), child: child);
        },
        child: widget.child,
      ),
    );
  }
}

class SkeletonBox extends StatelessWidget {
  const SkeletonBox({
    super.key,
    this.width,
    required this.height,
    this.radius = 8,
    this.color = const Color(0xFFE2E8F0),
  });

  final double? width;
  final double height;
  final double radius;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(radius),
      ),
    );
  }
}

class SkeletonLine extends StatelessWidget {
  const SkeletonLine({
    super.key,
    this.widthFactor = 1,
    this.height = 12,
    this.color = const Color(0xFFE2E8F0),
  });

  final double widthFactor;
  final double height;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: FractionallySizedBox(
        widthFactor: widthFactor.clamp(0.1, 1.0),
        child: SkeletonBox(height: height, radius: 6, color: color),
      ),
    );
  }
}

class ListSkeleton extends StatelessWidget {
  const ListSkeleton({super.key, this.rows = 4});
  final int rows;

  @override
  Widget build(BuildContext context) {
    return SkeletonShimmer(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 0; i < rows; i++) ...[
            if (i > 0) const SizedBox(height: 12),
            Row(
              children: [
                const SkeletonBox(width: 34, height: 34, radius: 9),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SkeletonLine(widthFactor: i.isEven ? 0.62 : 0.48, height: 12),
                      const SizedBox(height: 7),
                      SkeletonLine(widthFactor: i.isEven ? 0.85 : 0.72, height: 10, color: const Color(0xFFF1F5F9)),
                    ],
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class TableSkeleton extends StatelessWidget {
  const TableSkeleton({super.key, this.rows = 5});
  final int rows;

  @override
  Widget build(BuildContext context) {
    return SkeletonShimmer(
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: const [
                Expanded(flex: 3, child: SkeletonLine(widthFactor: 0.7, height: 11, color: Color(0xFFCBD5E1))),
                SizedBox(width: 16),
                Expanded(flex: 2, child: SkeletonLine(widthFactor: 0.65, height: 11, color: Color(0xFFCBD5E1))),
                SizedBox(width: 16),
                Expanded(flex: 2, child: SkeletonLine(widthFactor: 0.55, height: 11, color: Color(0xFFCBD5E1))),
                SizedBox(width: 16),
                Expanded(flex: 1, child: SkeletonLine(widthFactor: 0.8, height: 11, color: Color(0xFFCBD5E1))),
              ],
            ),
            const Divider(height: 22),
            for (var i = 0; i < rows; i++) ...[
              if (i > 0) const Divider(height: 20, color: KakshaColors.ruleSoft),
              Row(
                children: [
                  Expanded(
                    flex: 3,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SkeletonLine(widthFactor: i.isEven ? 0.75 : 0.58, height: 13),
                        const SizedBox(height: 6),
                        const SkeletonLine(widthFactor: 0.45, height: 10, color: Color(0xFFF1F5F9)),
                      ],
                    ),
                  ),
                  const SizedBox(width: 16),
                  Expanded(flex: 2, child: SkeletonLine(widthFactor: 0.7, height: 12)),
                  const SizedBox(width: 16),
                  Expanded(flex: 2, child: SkeletonBox(width: 74, height: 22, radius: 99, color: const Color(0xFFF1F5F9))),
                  const SizedBox(width: 16),
                  Expanded(flex: 1, child: SkeletonLine(widthFactor: 0.6, height: 12)),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class DashboardSkeleton extends StatelessWidget {
  const DashboardSkeleton({super.key});

  @override
  Widget build(BuildContext context) {
    final compact = MediaQuery.sizeOf(context).width < 700;
    return SkeletonShimmer(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.all(24),
            margin: const EdgeInsets.only(bottom: 18),
            decoration: BoxDecoration(
              color: const Color(0xFFE2E8F0),
              borderRadius: BorderRadius.circular(16),
            ),
            child: const Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SkeletonLine(widthFactor: 0.28, height: 11, color: Color(0xFFCBD5E1)),
                SizedBox(height: 12),
                SkeletonLine(widthFactor: 0.55, height: 22, color: Color(0xFFCBD5E1)),
                SizedBox(height: 10),
                SkeletonLine(widthFactor: 0.42, height: 12, color: Color(0xFFF1F5F9)),
              ],
            ),
          ),
          LayoutBuilder(
            builder: (context, constraints) {
              final cols = constraints.maxWidth >= 900 ? 4 : (constraints.maxWidth >= 520 ? 2 : 1);
              final cardWidth = (constraints.maxWidth - (cols - 1) * 12) / cols;
              return Wrap(
                spacing: 12,
                runSpacing: 12,
                children: List.generate(
                  4,
                  (_) => SizedBox(
                    width: cardWidth,
                    child: Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: KakshaColors.surface,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: KakshaColors.rule),
                      ),
                      child: const Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SkeletonLine(widthFactor: 0.45, height: 10),
                          SizedBox(height: 10),
                          SkeletonLine(widthFactor: 0.35, height: 22, color: Color(0xFFCBD5E1)),
                          SizedBox(height: 8),
                          SkeletonLine(widthFactor: 0.65, height: 10, color: Color(0xFFF1F5F9)),
                        ],
                      ),
                    ),
                  ),
                ),
              );
            },
          ),
          const SizedBox(height: 18),
          if (compact) ...[
            const PanelCard(child: ListSkeleton(rows: 3)),
            const SizedBox(height: 14),
            const PanelCard(child: ListSkeleton(rows: 3)),
          ] else
            const Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(child: PanelCard(child: ListSkeleton(rows: 4))),
                SizedBox(width: 16),
                Expanded(child: PanelCard(child: ListSkeleton(rows: 4))),
              ],
            ),
        ],
      ),
    );
  }
}

class PageContentSkeleton extends StatelessWidget {
  const PageContentSkeleton({super.key});

  @override
  Widget build(BuildContext context) {
    return SkeletonShimmer(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: const [
          Padding(
            padding: EdgeInsets.only(bottom: 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SkeletonLine(widthFactor: 0.32, height: 20, color: Color(0xFFCBD5E1)),
                SizedBox(height: 8),
                SkeletonLine(widthFactor: 0.56, height: 12),
              ],
            ),
          ),
          PanelCard(child: ListSkeleton(rows: 4)),
          SizedBox(height: 14),
          PanelCard(flush: true, child: TableSkeleton(rows: 3)),
        ],
      ),
    );
  }
}

class AppShellSkeleton extends StatelessWidget {
  const AppShellSkeleton({super.key});

  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 900;
    return Scaffold(
      backgroundColor: KakshaColors.page,
      body: Row(
        children: [
          if (wide)
            Container(
              width: 264,
              color: const Color(0xFF0F172A),
              padding: const EdgeInsets.all(20),
              child: const Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SkeletonBox(width: 170, height: 34, radius: 10, color: Color(0x1FFFFFFF)),
                  SizedBox(height: 24),
                  SkeletonBox(width: 190, height: 14, radius: 6, color: Color(0x1AFFFFFF)),
                  SizedBox(height: 14),
                  SkeletonBox(width: 165, height: 14, radius: 6, color: Color(0x14FFFFFF)),
                  SizedBox(height: 14),
                  SkeletonBox(width: 205, height: 14, radius: 6, color: Color(0x14FFFFFF)),
                  SizedBox(height: 14),
                  SkeletonBox(width: 150, height: 14, radius: 6, color: Color(0x14FFFFFF)),
                ],
              ),
            ),
          Expanded(
            child: SingleChildScrollView(
              padding: EdgeInsets.all(wide ? 28 : 16),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 1180),
                  child: const DashboardSkeleton(),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class AsyncPanel<T> extends StatelessWidget {
  const AsyncPanel({
    super.key,
    required this.loading,
    required this.error,
    required this.data,
    required this.onRetry,
    required this.builder,
    this.skeleton,
  });

  final bool loading;
  final Object? error;
  final T? data;
  final VoidCallback onRetry;
  final Widget Function(T data) builder;
  final Widget? skeleton;

  @override
  Widget build(BuildContext context) {
    if (error != null && data == null) {
      return CalloutBanner(
        title: 'Could not load data',
        message: error.toString(),
        tone: BadgeTone.bad,
        child: OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
      );
    }
    if (data == null && loading) {
      return skeleton ?? const PageContentSkeleton();
    }
    if (data == null) return const SizedBox.shrink();
    return Opacity(opacity: loading ? 0.65 : 1, child: builder(data as T));
  }
}

class TableCol<T> {
  const TableCol({
    required this.head,
    required this.cell,
    this.numeric = false,
    this.lead = false,
  });
  final String head;
  final Widget Function(T row) cell;
  final bool numeric;
  final bool lead;
}

class ResponsiveTable<T> extends StatelessWidget {
  const ResponsiveTable({
    super.key,
    required this.rows,
    required this.cols,
    required this.empty,
  });

  final List<T> rows;
  final List<TableCol<T>> cols;
  final Widget empty;

  @override
  Widget build(BuildContext context) {
    if (rows.isEmpty) return empty;
    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth < 640) {
          return Column(
            children: [
              for (var i = 0; i < rows.length; i++)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    border: i < rows.length - 1 ? const Border(bottom: BorderSide(color: KakshaColors.ruleSoft)) : null,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final c in cols)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 3),
                          child: c.lead
                              ? DefaultTextStyle.merge(
                                  style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                                  child: c.cell(rows[i]),
                                )
                              : Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    if (c.head.isNotEmpty)
                                      SizedBox(
                                        width: 112,
                                        child: Text(c.head, style: const TextStyle(color: KakshaColors.muted, fontSize: 12.5)),
                                      ),
                                    Expanded(child: c.cell(rows[i])),
                                  ],
                                ),
                        ),
                    ],
                  ),
                ),
            ],
          );
        }

        return _HorizontalScrollTable(
          minWidth: constraints.maxWidth,
          child: DataTable(
            headingRowColor: WidgetStateProperty.all(const Color(0xFFF7F8FA)),
            dataRowMaxHeight: double.infinity,
            dataRowMinHeight: 46,
            horizontalMargin: 14,
            columnSpacing: 18,
            columns: [
              for (final c in cols)
                DataColumn(
                  numeric: c.numeric,
                  label: Text(c.head, style: const TextStyle(fontWeight: FontWeight.w600, color: KakshaColors.ink2)),
                ),
            ],
            rows: [
              for (final r in rows)
                DataRow(
                  cells: [
                    for (final c in cols)
                      DataCell(
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 6),
                          child: c.cell(r),
                        ),
                      ),
                  ],
                ),
            ],
          ),
        );
      },
    );
  }
}

class _HorizontalScrollTable extends StatefulWidget {
  const _HorizontalScrollTable({required this.minWidth, required this.child});
  final double minWidth;
  final Widget child;

  @override
  State<_HorizontalScrollTable> createState() => _HorizontalScrollTableState();
}

class _HorizontalScrollTableState extends State<_HorizontalScrollTable> {
  final ScrollController _ctrl = ScrollController();

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scrollbar(
      controller: _ctrl,
      thumbVisibility: true,
      child: SingleChildScrollView(
        controller: _ctrl,
        scrollDirection: Axis.horizontal,
        child: ConstrainedBox(
          constraints: BoxConstraints(minWidth: widget.minWidth),
          child: widget.child,
        ),
      ),
    );
  }
}

enum FieldType { text, email, phone, date, number, time, password, select, textarea, checkbox, multiCheck, image }

class FieldOption {
  const FieldOption({required this.value, required this.label});
  final String value;
  final String label;
}

class FormFieldSpec {
  const FormFieldSpec({
    required this.name,
    required this.label,
    this.type = FieldType.text,
    this.requiredField = false,
    this.hint,
    this.placeholder,
    this.maxLength,
    this.options = const [],
    this.optionsBuilder,
    this.showIf,
    this.validator,
  });

  final String name;
  final String label;
  final FieldType type;
  final bool requiredField;
  final String? hint;
  final String? placeholder;
  final int? maxLength;
  final List<FieldOption> options;
  final List<FieldOption> Function(Map<String, dynamic> values)? optionsBuilder;
  final bool Function(Map<String, dynamic> values)? showIf;
  final String? Function(dynamic value, Map<String, dynamic> allValues)? validator;
}

Future<bool?> showConfirmDialog(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
  bool danger = false,
  required Future<void> Function() onConfirm,
}) {
  return showDialog<bool>(
    context: context,
    builder: (ctx) {
      var busy = false;
      return StatefulBuilder(
        builder: (ctx, setState) => AlertDialog(
          title: Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Text(message),
          ),
          actions: [
            OutlinedButton(
              onPressed: busy ? null : () => Navigator.of(ctx).pop(false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              style: danger ? FilledButton.styleFrom(backgroundColor: KakshaColors.bad) : null,
              onPressed: busy
                  ? null
                  : () async {
                      setState(() => busy = true);
                      try {
                        await onConfirm();
                        if (ctx.mounted) Navigator.of(ctx).pop(true);
                      } catch (e) {
                        appToast.error(e.toString());
                        if (ctx.mounted) setState(() => busy = false);
                      }
                    },
              child: Text(busy ? 'Working…' : confirmLabel),
            ),
          ],
        ),
      );
    },
  );
}

Future<void> showFormDialog(
  BuildContext context, {
  required String title,
  String? intro,
  required List<FormFieldSpec> fields,
  required Map<String, dynamic> initial,
  String submitLabel = 'Save',
  required Future<void> Function(Map<String, dynamic> values) onSubmit,
}) {
  final values = Map<String, dynamic>.from(initial);
  final controllers = <String, TextEditingController>{};
  for (final f in fields) {
    if (f.type != FieldType.checkbox &&
        f.type != FieldType.multiCheck &&
        f.type != FieldType.select &&
        f.type != FieldType.image) {
      controllers[f.name] = TextEditingController(text: (values[f.name] ?? '').toString());
    }
  }

  return showDialog<void>(
    context: context,
    builder: (ctx) {
      var busy = false;
      var formError = '';
      final fieldErrors = <String, String>{};

      return StatefulBuilder(
        builder: (ctx, setState) {
          final visible = fields.where((f) => f.showIf == null || f.showIf!(values)).toList();

          Future<void> submit() async {
            final errs = <String, String>{};
            for (final f in visible) {
              if (f.type != FieldType.checkbox &&
                  f.type != FieldType.multiCheck &&
                  f.type != FieldType.select &&
                  f.type != FieldType.image) {
                values[f.name] = controllers[f.name]?.text ?? '';
              }
              final v = values[f.name];
              final isEmpty = v == null || (v is String && v.trim().isEmpty) || (v is List && v.isEmpty);
              if (f.requiredField && isEmpty) {
                errs[f.name] = (f.type == FieldType.select || f.type == FieldType.multiCheck || f.type == FieldType.image)
                    ? 'Choose ${f.label.toLowerCase()}.'
                    : 'Enter ${f.label.toLowerCase()}.';
              } else if (!isEmpty && v is String) {
                final trimmed = v.trim();
                if (f.maxLength != null && trimmed.length > f.maxLength!) {
                  errs[f.name] = 'Use ${f.maxLength} characters or fewer.';
                } else if (f.type == FieldType.email && !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(trimmed)) {
                  errs[f.name] = 'Enter a valid email address.';
                } else if (f.type == FieldType.phone) {
                  final digits = trimmed.replaceAll(RegExp(r'\D'), '');
                  if (!RegExp(r'^[0-9+\-\s().]+$').hasMatch(trimmed) || digits.length < 7 || digits.length > 15) {
                    errs[f.name] = 'Enter a valid phone number (7 to 15 digits).';
                  }
                } else if (f.type == FieldType.date) {
                  if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(trimmed)) {
                    errs[f.name] = 'Use YYYY-MM-DD format.';
                  } else {
                    final parsed = DateTime.tryParse(trimmed);
                    final roundtrip = parsed == null
                        ? ''
                        : '${parsed.year.toString().padLeft(4, '0')}-${parsed.month.toString().padLeft(2, '0')}-${parsed.day.toString().padLeft(2, '0')}';
                    if (parsed == null || roundtrip != trimmed) {
                      errs[f.name] = 'Enter a real calendar date.';
                    }
                  }
                } else if (f.type == FieldType.number && double.tryParse(trimmed) == null) {
                  errs[f.name] = 'Enter a valid number.';
                }
              }
              if (!errs.containsKey(f.name) && f.validator != null) {
                final customErr = f.validator!(v, values);
                if (customErr != null && customErr.isNotEmpty) {
                  errs[f.name] = customErr;
                }
              }
            }
            if (errs.isNotEmpty) {
              setState(() {
                fieldErrors
                  ..clear()
                  ..addAll(errs);
                formError = '';
              });
              return;
            }
            setState(() {
              busy = true;
              formError = '';
              fieldErrors.clear();
            });
            try {
              await onSubmit(values);
              if (ctx.mounted) Navigator.of(ctx).pop();
            } on ApiException catch (e) {
              if (ctx.mounted) {
                setState(() {
                  busy = false;
                  if (e.fields.isNotEmpty) {
                    fieldErrors
                      ..clear()
                      ..addAll(e.fields);
                  }
                  formError = e.message;
                });
              }
            } catch (e) {
              if (ctx.mounted) {
                setState(() {
                  busy = false;
                  formError = e.toString();
                });
              }
            }
          }

          return AlertDialog(
            title: Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
            content: SizedBox(
              width: 520,
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (intro != null && intro.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Text(intro, style: const TextStyle(color: KakshaColors.muted, fontSize: 13.5)),
                      ),
                    if (formError.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: CalloutBanner(message: formError, tone: BadgeTone.bad),
                      ),
                    for (final f in visible) ...[
                      _buildField(ctx, f, values, controllers, fieldErrors[f.name], (val) {
                        setState(() {
                          values[f.name] = val;
                          fieldErrors.remove(f.name);
                        });
                      }),
                      const SizedBox(height: 12),
                    ],
                  ],
                ),
              ),
            ),
            actions: [
              OutlinedButton(
                onPressed: busy ? null : () => Navigator.of(ctx).pop(),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: busy ? null : submit,
                child: Text(busy ? 'Saving…' : submitLabel),
              ),
            ],
          );
        },
      );
    },
  );
}

Widget _buildField(
  BuildContext ctx,
  FormFieldSpec f,
  Map<String, dynamic> values,
  Map<String, TextEditingController> controllers,
  String? error,
  void Function(dynamic value) onChanged,
) {
  final opts = f.optionsBuilder != null ? f.optionsBuilder!(values) : f.options;

  if (f.type == FieldType.checkbox) {
    return CheckboxListTile(
      contentPadding: EdgeInsets.zero,
      controlAffinity: ListTileControlAffinity.leading,
      title: Text(f.label, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
      subtitle: f.hint != null ? Text(f.hint!, style: const TextStyle(fontSize: 12, color: KakshaColors.muted)) : null,
      value: values[f.name] == true,
      onChanged: (v) => onChanged(v ?? false),
    );
  }

  if (f.type == FieldType.multiCheck) {
    final current = List<String>.from((values[f.name] as List<dynamic>?) ?? []);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(f.label, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
        const SizedBox(height: 6),
        if (opts.isEmpty)
          const Text('Nothing to choose from yet.', style: TextStyle(color: KakshaColors.muted, fontSize: 13))
        else
          Wrap(
            spacing: 12,
            runSpacing: 4,
            children: [
              for (final o in opts)
                FilterChip(
                  label: Text(o.label),
                  selected: current.contains(o.value),
                  onSelected: (sel) {
                    final next = List<String>.from(current);
                    if (sel && !next.contains(o.value)) next.add(o.value);
                    if (!sel) next.remove(o.value);
                    onChanged(next);
                  },
                ),
            ],
          ),
        if (error != null)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(error, style: const TextStyle(color: KakshaColors.bad, fontSize: 12, fontWeight: FontWeight.w600)),
          ),
      ],
    );
  }

  if (f.type == FieldType.select) {
    final seen = <String>{};
    final dedupedOpts = <FieldOption>[
      for (final o in opts)
        if (seen.add(o.value)) o,
    ];
    final hasBlank = dedupedOpts.any((o) => o.value == '');
    final items = <DropdownMenuItem<String>>[
      if (!hasBlank)
        const DropdownMenuItem(value: '', child: Text('Choose…', overflow: TextOverflow.ellipsis, maxLines: 1)),
      for (final o in dedupedOpts)
        DropdownMenuItem(value: o.value, child: Text(o.label, overflow: TextOverflow.ellipsis, maxLines: 1)),
    ];
    final curVal = (values[f.name] ?? '').toString();
    final validVal = items.any((i) => i.value == curVal)
        ? curVal
        : (items.any((i) => i.value == '') ? '' : (items.isNotEmpty ? items.first.value : null));
    return DropdownButtonFormField<String>(
      initialValue: validVal,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: f.requiredField ? f.label : '${f.label} (optional)',
        helperText: error == null ? f.hint : null,
        errorText: error,
      ),
      items: items,
      onChanged: (v) => onChanged(v ?? ''),
    );
  }

  if (f.type == FieldType.image) {
    final current = (values[f.name] as String?) ?? '';
    final helpText = error ?? f.hint;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          f.requiredField ? f.label : '${f.label} (optional)',
          style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
        ),
        const SizedBox(height: 6),
        Row(
          children: [
            SchoolLogo(logo: current, size: 64),
            const SizedBox(width: 12),
            Expanded(
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  OutlinedButton.icon(
                    onPressed: () async {
                      try {
                        final picked = await FilePicker.pickFile(type: FileType.image);
                        if (picked == null) return;
                        final bytes = await picked.readAsBytes();
                        if (!ctx.mounted) return;
                        onChanged(encodeSchoolLogo(bytes));
                      } on FormatException catch (e) {
                        appToast.error(e.message.toString());
                      } catch (e) {
                        appToast.error(e.toString());
                      }
                    },
                    icon: const Icon(Icons.image_outlined, size: 16),
                    label: Text(current.isEmpty ? 'Choose logo' : 'Change logo'),
                  ),
                  if (current.isNotEmpty)
                    TextButton(
                      onPressed: () => onChanged(''),
                      child: const Text('Remove logo'),
                    ),
                ],
              ),
            ),
          ],
        ),
        if (helpText != null)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              helpText,
              style: TextStyle(fontSize: 12, color: error != null ? KakshaColors.bad : KakshaColors.muted),
            ),
          ),
      ],
    );
  }

  final ctrl = controllers[f.name]!;
  return TextField(
    controller: ctrl,
    obscureText: f.type == FieldType.password,
    maxLines: f.type == FieldType.textarea ? 3 : 1,
    maxLength: f.maxLength,
    keyboardType: switch (f.type) {
      FieldType.email => TextInputType.emailAddress,
      FieldType.phone => TextInputType.phone,
      FieldType.number => const TextInputType.numberWithOptions(decimal: true),
      FieldType.textarea => TextInputType.multiline,
      _ => TextInputType.text,
    },
    decoration: InputDecoration(
      labelText: f.requiredField ? f.label : '${f.label} (optional)',
      hintText: f.placeholder ?? (f.type == FieldType.date ? 'YYYY-MM-DD' : f.type == FieldType.time ? 'HH:MM' : null),
      counterText: f.maxLength != null ? '' : null,
      helperText: error == null ? f.hint : null,
      errorText: error,
      suffixIcon: f.type == FieldType.date
          ? IconButton(
              tooltip: 'Pick date',
              icon: const Icon(Icons.calendar_today_outlined, size: 18),
              onPressed: () async {
                final initialDate = DateTime.tryParse(ctrl.text) ?? DateTime.now();
                final picked = await showDatePicker(
                  context: ctx,
                  initialDate: initialDate,
                  firstDate: DateTime(1950),
                  lastDate: DateTime(2050),
                );
                if (picked != null) {
                  final iso = '${picked.year.toString().padLeft(4, '0')}-${picked.month.toString().padLeft(2, '0')}-${picked.day.toString().padLeft(2, '0')}';
                  ctrl.text = iso;
                  onChanged(iso);
                }
              },
            )
          : null,
    ),
    onChanged: onChanged,
  );
}

Future<void> showCsvExportDialog(
  BuildContext context, {
  required String filename,
  required List<Map<String, dynamic>> rows,
}) {
  final csv = CsvUtil.toCsv(rows);
  return showDialog<void>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text('Export: $filename', style: const TextStyle(fontWeight: FontWeight.w700)),
      content: SizedBox(
        width: 680,
        child: rows.isEmpty
            ? const EmptyState(title: 'Nothing to export yet', subtitle: 'There are no records of this kind.')
            : Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${rows.length} row${rows.length == 1 ? '' : 's'} ready. Copy the CSV below to paste into Excel or Google Sheets.'),
                  const SizedBox(height: 10),
                  Container(
                    constraints: const BoxConstraints(maxHeight: 280),
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF7F8FA),
                      border: Border.all(color: KakshaColors.rule),
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: SingleChildScrollView(
                      child: SelectableText(
                        csv,
                        style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
                      ),
                    ),
                  ),
                ],
              ),
      ),
      actions: [
        OutlinedButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
        OutlinedButton.icon(
          onPressed: rows.isEmpty
              ? null
              : () async {
                  await Clipboard.setData(ClipboardData(text: csv));
                  appToast.success('CSV copied to clipboard ($filename)');
                },
          icon: const Icon(Icons.copy, size: 16),
          label: const Text('Copy CSV'),
        ),
        FilledButton.icon(
          onPressed: rows.isEmpty
              ? null
              : () async {
                  final ok = await downloadCsvFile(filename, csv);
                  if (ok) {
                    appToast.success('Downloaded $filename');
                  } else {
                    await Clipboard.setData(ClipboardData(text: csv));
                    appToast.info('CSV copied to clipboard ($filename)');
                  }
                },
          icon: const Icon(Icons.download_outlined, size: 16),
          label: const Text('Download .csv'),
        ),
      ],
    ),
  );
}
