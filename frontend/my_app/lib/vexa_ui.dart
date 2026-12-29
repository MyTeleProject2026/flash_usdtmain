import 'package:flutter/material.dart';

class VexaColors {
  static const navy = Color(0xFF061426);
  static const deep = Color(0xFF0A203B);
  static const panel = Color(0xFF102B49);
  static const panelLight = Color(0xFF173D63);
  static const blue = Color(0xFF087FE8);
  static const cyan = Color(0xFF55C7FF);
  static const muted = Color(0xFFA8C2DA);
  static const green = Color(0xFF35C98A);
  static const border = Color(0xFF24547D);
}

class VexaBackground extends StatelessWidget {
  final Widget child;
  const VexaBackground({super.key, required this.child});
  @override
  Widget build(BuildContext context) => Container(
    decoration: const BoxDecoration(
      gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
        colors: [Color(0xFF123B64), VexaColors.navy, Color(0xFF040D19)]),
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
        colors: [Color(0xFF8BD8FF), VexaColors.blue, Color(0xFF064A9A)]),
      border: Border.all(color: const Color(0xFFB7E6FF), width: 1.2),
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
        colors: [Color(0xFF173D63), VexaColors.panel, Color(0xFF0A2038)]),
      borderRadius: BorderRadius.circular(22),
      border: Border.all(color: VexaColors.border.withOpacity(.8)),
      boxShadow: [BoxShadow(color: Colors.black.withOpacity(.2), blurRadius: 18, offset: const Offset(0, 8))],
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

class VexaPageIntro extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  const VexaPageIntro({super.key, required this.icon, required this.title, required this.subtitle});

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 18),
    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Container(
        width: 48,
        height: 48,
        decoration: BoxDecoration(
          color: VexaColors.blue.withOpacity(.18),
          borderRadius: BorderRadius.circular(15),
          border: Border.all(color: VexaColors.border),
        ),
        child: Icon(icon, color: VexaColors.cyan, size: 24),
      ),
      const SizedBox(width: 13),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title, style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800)),
        const SizedBox(height: 5),
        Text(subtitle, style: const TextStyle(color: VexaColors.muted, fontSize: 12, height: 1.4)),
      ])),
    ]),
  );
}

class VexaStatusBadge extends StatelessWidget {
  final String label;
  final IconData icon;
  final Color color;
  const VexaStatusBadge({super.key, required this.label, this.icon = Icons.circle, this.color = VexaColors.cyan});

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
    decoration: BoxDecoration(
      color: color.withOpacity(.12),
      borderRadius: BorderRadius.circular(30),
      border: Border.all(color: color.withOpacity(.35)),
    ),
    child: Row(mainAxisSize: MainAxisSize.min, children: [
      Icon(icon, size: 13, color: color),
      const SizedBox(width: 6),
      Text(label, style: TextStyle(color: color, fontSize: 11, fontWeight: FontWeight.w700)),
    ]),
  );
}

class VexaNotice extends StatelessWidget {
  final String message;
  final IconData icon;
  final Color color;
  const VexaNotice({super.key, required this.message, this.icon = Icons.info_outline_rounded, this.color = VexaColors.cyan});

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(13),
    decoration: BoxDecoration(
      color: color.withOpacity(.09),
      borderRadius: BorderRadius.circular(15),
      border: Border.all(color: color.withOpacity(.28)),
    ),
    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Icon(icon, color: color, size: 18),
      const SizedBox(width: 10),
      Expanded(child: Text(message, style: TextStyle(color: color, fontSize: 12, height: 1.45))),
    ]),
  );
}

class VexaInfoRow extends StatelessWidget {
  final String label;
  final String value;
  final IconData icon;
  const VexaInfoRow({super.key, required this.label, required this.value, required this.icon});

  @override
  Widget build(BuildContext context) => Row(children: [
    Container(
      width: 34,
      height: 34,
      decoration: BoxDecoration(color: VexaColors.blue.withOpacity(.16), borderRadius: BorderRadius.circular(11)),
      child: Icon(icon, color: VexaColors.cyan, size: 17),
    ),
    const SizedBox(width: 11),
    Expanded(child: Text(label, style: const TextStyle(color: VexaColors.muted, fontSize: 12))),
    const SizedBox(width: 8),
    Flexible(child: Text(value, textAlign: TextAlign.right, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700))),
  ]);
}


class VexaMetricCard extends StatelessWidget {
  final String label;
  final String value;
  final String caption;
  final IconData icon;
  final Color accent;

  const VexaMetricCard({
    super.key,
    required this.label,
    required this.value,
    required this.caption,
    required this.icon,
    this.accent = VexaColors.cyan,
  });

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: VexaColors.panel.withOpacity(.82),
          borderRadius: BorderRadius.circular(17),
          border: Border.all(color: VexaColors.border.withOpacity(.75)),
        ),
        child: Row(
          children: [
            Container(
              width: 38,
              height: 38,
              decoration: BoxDecoration(
                color: accent.withOpacity(.13),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, color: accent, size: 19),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(label.toUpperCase(),
                      style: const TextStyle(
                        color: VexaColors.muted,
                        fontSize: 9,
                        letterSpacing: .8,
                        fontWeight: FontWeight.w700,
                      )),
                  const SizedBox(height: 4),
                  Text(value,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      )),
                  const SizedBox(height: 2),
                  Text(caption,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: VexaColors.muted,
                        fontSize: 10,
                        height: 1.25,
                      )),
                ],
              ),
            ),
          ],
        ),
      );
}
