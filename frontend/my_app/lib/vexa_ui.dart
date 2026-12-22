import 'package:flutter/material.dart';

class VexaColors {
  static const navy = Color(0xFF061A14);
  static const deep = Color(0xFF08251A);
  static const panel = Color(0xFF103526);
  static const panelLight = Color(0xFF174B35);
  static const blue = Color(0xFF16A765);
  static const cyan = Color(0xFF59F0A5);
  static const muted = Color(0xFFA4CDB6);
  static const green = Color(0xFF48D6A0);
}

class VexaBackground extends StatelessWidget {
  final Widget child;
  const VexaBackground({super.key, required this.child});
  @override
  Widget build(BuildContext context) => Container(
    decoration: const BoxDecoration(
      gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
        colors: [Color(0xFF103B29), VexaColors.navy, Color(0xFF04110C)]),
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
        colors: [Color(0xFF8BFFC1), Color(0xFF16A765), Color(0xFF075A37)]),
      border: Border.all(color: const Color(0xFFB5FFD5), width: 1.2),
      boxShadow: [BoxShadow(color: VexaColors.cyan.withOpacity(.22), blurRadius: 18, spreadRadius: 1)],
    ),
    child: Center(child: Container(
      width: size * .68, height: size * .68,
      decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.white.withOpacity(.8), width: 1.4)),
      child: Center(child: Text('₮', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: size * .43))),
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
        colors: [Color(0xFF1A5139), VexaColors.panel, Color(0xFF0B2A1C)]),
      borderRadius: BorderRadius.circular(22),
      border: Border.all(color: const Color(0xFF397A56).withOpacity(.65)),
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
