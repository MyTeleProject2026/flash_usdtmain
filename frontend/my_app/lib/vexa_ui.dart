import 'package:flutter/material.dart';

class VexaColors {
  static const navy = Color(0xFF061426);
  static const deep = Color(0xFF091D33);
  static const panel = Color(0xFF102B49);
  static const panelLight = Color(0xFF163B60);
  static const blue = Color(0xFF087FE8);
  static const cyan = Color(0xFF35D7FF);
  static const muted = Color(0xFF9DB8D3);
  static const green = Color(0xFF48D6A0);
}

class VexaBackground extends StatelessWidget {
  final Widget child;
  const VexaBackground({super.key, required this.child});
  @override
  Widget build(BuildContext context) => Container(
    decoration: const BoxDecoration(
      gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
        colors: [Color(0xFF0C2948), VexaColors.navy, Color(0xFF07101F)]),
    ),
    child: child,
  );
}

class VexaLogo extends StatelessWidget {
  final double size;
  const VexaLogo({super.key, this.size = 42});
  @override
  Widget build(BuildContext context) => Container(
    width: size, height: size,
    decoration: BoxDecoration(
      shape: BoxShape.circle,
      gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
        colors: [Color(0xFF67E7FF), VexaColors.blue, Color(0xFF0750A5)]),
      border: Border.all(color: const Color(0xFF8DEBFF), width: 1.2),
      boxShadow: [BoxShadow(color: VexaColors.cyan.withOpacity(.22), blurRadius: 18, spreadRadius: 1)],
    ),
    child: Center(child: Container(
      width: size * .68, height: size * .68,
      decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.white.withOpacity(.8), width: 1.4)),
      child: Center(child: Text('T', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: size * .43))),
    )),
  );
}

class VexaPanel extends StatelessWidget {
  final Widget child;
  final EdgeInsets padding;
  final Gradient? gradient;
  const VexaPanel({super.key, required this.child, this.padding = const EdgeInsets.all(16), this.gradient});
  @override
  Widget build(BuildContext context) => Container(
    padding: padding,
    decoration: BoxDecoration(
      gradient: gradient ?? const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
        colors: [Color(0xFF173B60), VexaColors.panel, Color(0xFF0D2440)]),
      borderRadius: BorderRadius.circular(22),
      border: Border.all(color: const Color(0xFF2B5A83).withOpacity(.65)),
      boxShadow: [BoxShadow(color: Colors.black.withOpacity(.16), blurRadius: 18, offset: const Offset(0, 8))],
    ),
    child: child,
  );
}

class VexaSectionTitle extends StatelessWidget {
  final String title;
  final String? subtitle;
  const VexaSectionTitle(this.title, {super.key, this.subtitle});
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 12, top: 8),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(title, style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w700)),
      if (subtitle != null) Padding(padding: const EdgeInsets.only(top: 3), child: Text(subtitle!, style: const TextStyle(color: VexaColors.muted, fontSize: 12))),
    ]),
  );
}
