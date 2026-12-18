import 'dart:async';
import 'package:flutter/material.dart';
import 'theme.dart';

enum ToastKind { success, error, info, warning }

class ToastItem {
  ToastItem({required this.id, required this.kind, required this.message, this.title});
  final int id;
  final ToastKind kind;
  final String message;
  final String? title;
}

class ToastController extends ChangeNotifier {
  final List<ToastItem> _items = [];
  int _seq = 1;

  List<ToastItem> get items => List.unmodifiable(_items);

  void show(ToastKind kind, String message, {String? title}) {
    final id = _seq++;
    _items.add(ToastItem(id: id, kind: kind, message: message, title: title));
    if (_items.length > 3) _items.removeAt(0);
    notifyListeners();
    final duration = kind == ToastKind.error ? const Duration(seconds: 6) : const Duration(seconds: 4);
    Timer(duration, () => dismiss(id));
  }

  void success(String message, {String? title}) => show(ToastKind.success, message, title: title);
  void error(String message, {String? title}) => show(ToastKind.error, message, title: title);
  void info(String message, {String? title}) => show(ToastKind.info, message, title: title);
  void warning(String message, {String? title}) => show(ToastKind.warning, message, title: title);

  void dismiss(int id) {
    final before = _items.length;
    _items.removeWhere((t) => t.id == id);
    if (_items.length != before) notifyListeners();
  }
}

final ToastController appToast = ToastController();

class ToastOverlay extends StatelessWidget {
  const ToastOverlay({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        child,
        Positioned(
          right: 18,
          bottom: 18,
          left: MediaQuery.sizeOf(context).width < 520 ? 16 : null,
          child: SafeArea(
            child: ListenableBuilder(
              listenable: appToast,
              builder: (context, _) {
                final items = appToast.items;
                if (items.isEmpty) return const SizedBox.shrink();
                return ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 420),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      for (final item in items)
                        Padding(
                          padding: const EdgeInsets.only(top: 10),
                          child: _ToastCard(key: ValueKey(item.id), item: item),
                        ),
                    ],
                  ),
                );
              },
            ),
          ),
        ),
      ],
    );
  }
}

class _ToastCard extends StatelessWidget {
  const _ToastCard({super.key, required this.item});
  final ToastItem item;

  @override
  Widget build(BuildContext context) {
    final (accent, icon) = switch (item.kind) {
      ToastKind.success => (const Color(0xFF34D399), Icons.check_circle_rounded),
      ToastKind.error => (const Color(0xFFF87171), Icons.error_rounded),
      ToastKind.warning => (const Color(0xFFFBBF24), Icons.warning_amber_rounded),
      ToastKind.info => (const Color(0xFF60A5FA), Icons.notifications_active_rounded),
    };
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
      builder: (context, t, child) => Transform.translate(
        offset: Offset(0, (1 - t) * 14),
        child: Opacity(opacity: t, child: child),
      ),
      child: Material(
        color: KakshaColors.ink,
        elevation: 14,
        shadowColor: const Color(0x440F172A),
        borderRadius: BorderRadius.circular(14),
        child: Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: Colors.white.withValues(alpha: 0.12)),
          ),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            children: [
              Container(
                width: 32,
                height: 32,
                decoration: BoxDecoration(
                  color: accent.withValues(alpha: 0.18),
                  borderRadius: BorderRadius.circular(9),
                ),
                child: Icon(icon, color: accent, size: 19),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (item.title != null && item.title!.isNotEmpty)
                      Text(
                        item.title!,
                        style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 13),
                      ),
                    Text(
                      item.message,
                      style: const TextStyle(color: Color(0xFFE2E8F0), fontSize: 13, height: 1.35),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 6),
              IconButton(
                visualDensity: VisualDensity.compact,
                icon: const Icon(Icons.close, color: Color(0xFF94A3B8), size: 17),
                onPressed: () => appToast.dismiss(item.id),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
