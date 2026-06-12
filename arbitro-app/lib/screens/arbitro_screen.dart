import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import '../models/veredicto.dart';
import '../services/ws_service.dart';
import 'tatami_screen.dart';

enum _State { idle, esperando, resultado, confirmado, rechazado, otraVista }

class ArbitroScreen extends StatefulWidget {
  final String nombre;
  final String tatami;

  const ArbitroScreen(
      {super.key, required this.nombre, required this.tatami});

  @override
  State<ArbitroScreen> createState() => _ArbitroScreenState();
}

class _ArbitroScreenState extends State<ArbitroScreen> {
  _State _estado = _State.idle;
  Veredicto? _veredicto;
  String? _notificacion;
  final _ws = WsService();
  late final _sub = _ws.stream.listen(_onMessage);

  @override
  void initState() {
    super.initState();
    _sub; // fuerza inicialización del listener
  }

  @override
  void dispose() {
    _sub.cancel();
    super.dispose();
  }

  void _onMessage(Map<String, dynamic> msg) {
    if (!mounted) return;
    final tipo = msg['tipo'] as String? ?? '';

    switch (tipo) {
      case 'veredicto':
        setState(() {
          _veredicto = Veredicto.fromJson(msg);
          _estado = _State.resultado;
          _notificacion = null;
        });

      case 'notificacion':
        setState(() => _notificacion = msg['mensaje'] as String?);
        Future.delayed(const Duration(seconds: 4), () {
          if (mounted) setState(() => _notificacion = null);
        });

      case 'resultado_voto':
        final mayoria = msg['mayoria'] as bool? ?? false;
        if (mayoria) {
          final accion = msg['accion'] as String? ?? '';
          setState(() {
            _estado =
                accion == 'aceptar' ? _State.confirmado : _State.rechazado;
          });
          Future.delayed(const Duration(seconds: 4), () {
            if (mounted) {
              setState(() {
                _estado = _State.idle;
                _veredicto = null;
              });
            }
          });
        }

      case 'cancelar_revision':
        if (_estado == _State.esperando) {
          setState(() => _estado = _State.idle);
        }

      case '_disconnected':
        _showDesconectado();
    }
  }

  void _showDesconectado() {
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (_) => AlertDialog(
        title: const Text('Conexion perdida'),
        content:
            const Text('Se desconecto del servidor. Vuelve a conectarte.'),
        actions: [
          TextButton(
            onPressed: () {
              Navigator.of(context).pop();
              Navigator.pushReplacement(
                context,
                MaterialPageRoute(
                  builder: (_) => TatamiScreen(
                    serverIp: _ws.serverIp ?? '',
                    nombre: widget.nombre,
                  ),
                ),
              );
            },
            child: const Text('Reconectar'),
          ),
        ],
      ),
    );
  }

  void _solicitarRevision() {
    final ctrl = TextEditingController();
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Solicitar revision'),
        content: TextField(
          controller: ctrl,
          decoration: const InputDecoration(
            labelText: 'Descripcion (opcional)',
            border: OutlineInputBorder(),
          ),
          autofocus: true,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancelar'),
          ),
          ElevatedButton(
            onPressed: () {
              Navigator.pop(ctx);
              _ws.send({
                'tipo': 'solicitar_revision',
                'tatami': widget.tatami,
                'descripcion': ctrl.text.trim(),
              });
              setState(() => _estado = _State.esperando);
            },
            child: const Text('Solicitar'),
          ),
        ],
      ),
    );
  }

  void _cancelar() {
    _ws.send({'tipo': 'cancelar_revision', 'tatami': widget.tatami});
    setState(() => _estado = _State.idle);
  }

  void _votar(String accion) {
    if (_veredicto == null) return;
    _ws.send({'tipo': 'voto', 'id': _veredicto!.id, 'accion': accion});
    if (accion == 'otra_vista') {
      setState(() => _estado = _State.otraVista);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        backgroundColor: const Color(0xFF0A0A14),
        automaticallyImplyLeading: false,
        title: Row(children: [
          Text('VAR-IA-JUDO',
              style: TextStyle(
                  color: theme.colorScheme.primary,
                  fontWeight: FontWeight.bold,
                  letterSpacing: 1.5)),
          const SizedBox(width: 16),
          Chip(
            label: Text(widget.nombre),
            backgroundColor: const Color(0xFF16213E),
            labelStyle: const TextStyle(fontSize: 13),
          ),
          const SizedBox(width: 8),
          Chip(
            label: Text(widget.tatami),
            backgroundColor: theme.colorScheme.primary,
            labelStyle:
                const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
          ),
        ]),
        actions: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Icon(
              _ws.isConnected ? Icons.wifi : Icons.wifi_off,
              color: _ws.isConnected ? Colors.greenAccent : Colors.red,
            ),
          ),
        ],
      ),
      body: Stack(children: [
        _buildBody(),
        if (_notificacion != null) _buildBanner(),
      ]),
    );
  }

  Widget _buildBody() {
    return switch (_estado) {
      _State.idle => _buildIdle(),
      _State.esperando => _buildEsperando(),
      _State.resultado => _buildResultado(),
      _State.confirmado => _buildFinal(
          'RESULTADO ACEPTADO', Colors.greenAccent, Icons.check_circle),
      _State.rechazado =>
        _buildFinal('RESULTADO RECHAZADO', Colors.red, Icons.cancel),
      _State.otraVista => _buildFinal(
          'ESPERANDO OTRA VISTA...', Colors.orange, Icons.refresh,
          showSpinner: true),
    };
  }

  Widget _buildIdle() {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          const Icon(Icons.sports_martial_arts,
              size: 96, color: Colors.white24),
          const SizedBox(height: 24),
          const Text('Listo para revision',
              style: TextStyle(color: Colors.white54, fontSize: 18)),
          const SizedBox(height: 40),
          ElevatedButton.icon(
            onPressed: _solicitarRevision,
            icon: const Icon(Icons.play_circle_outline, size: 28),
            label: const Text('SOLICITAR REVISION',
                style: TextStyle(fontSize: 20, letterSpacing: 1)),
            style: ElevatedButton.styleFrom(
              padding:
                  const EdgeInsets.symmetric(horizontal: 48, vertical: 20),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildEsperando() {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          const SizedBox(
            width: 64,
            height: 64,
            child: CircularProgressIndicator(strokeWidth: 5),
          ),
          const SizedBox(height: 32),
          const Text('ESPERANDO CLIP...',
              style: TextStyle(
                  fontSize: 26,
                  fontWeight: FontWeight.bold,
                  color: Colors.white70,
                  letterSpacing: 2)),
          const SizedBox(height: 48),
          OutlinedButton.icon(
            onPressed: _cancelar,
            icon: const Icon(Icons.close, color: Colors.red),
            label: const Text('Cancelar revision',
                style: TextStyle(color: Colors.red, fontSize: 16)),
            style: OutlinedButton.styleFrom(
              side: const BorderSide(color: Colors.red),
              padding:
                  const EdgeInsets.symmetric(horizontal: 32, vertical: 14),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildResultado() {
    final v = _veredicto!;
    final serverIp = _ws.serverIp ?? 'localhost';
    return Row(
      children: [
        // Clip de video: pestañas CRUDO / ANÁLISIS IA
        if (v.clipUrl != null)
          Expanded(
            flex: 3,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: _ClipWidget(
                rawUrl: 'http://$serverIp:8000${v.clipUrl!}',
                annotatedUrl: v.annotatedUrl != null
                    ? 'http://$serverIp:8000${v.annotatedUrl!}'
                    : null,
              ),
            ),
          ),
        // Maniquí SMPL-X
        if (v.maniquiPng != null)
          Expanded(
            flex: 2,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: _ManiquiWidget(base64Data: v.maniquiPng!),
            ),
          ),
        // Tarjeta veredicto + botones
        Expanded(
          flex: 3,
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  padding: const EdgeInsets.all(24),
                  decoration: BoxDecoration(
                    color: v.claseColor.withOpacity(0.12),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: v.claseColor, width: 2),
                  ),
                  child: Column(
                    children: [
                      Text(
                        v.claseDisplay,
                        style: TextStyle(
                          fontSize: 36,
                          fontWeight: FontWeight.bold,
                          color: v.claseColor,
                          letterSpacing: 2,
                        ),
                        textAlign: TextAlign.center,
                      ),
                      const SizedBox(height: 10),
                      Text(
                        '${(v.confianza * 100).toStringAsFixed(1)}% de confianza',
                        style: const TextStyle(
                            fontSize: 18, color: Colors.white60),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        v.ukeDisplay,
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w600,
                          color: v.ukeColor,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 24),
                Row(children: [
                  Expanded(
                    child: _VotoBtn(
                      label: 'ACEPTAR',
                      color: Colors.green,
                      icon: Icons.check,
                      onTap: () => _votar('aceptar'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: _VotoBtn(
                      label: 'RECHAZAR',
                      color: Colors.red,
                      icon: Icons.close,
                      onTap: () => _votar('rechazar'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: _VotoBtn(
                      label: 'OTRA VISTA',
                      color: Colors.orange,
                      icon: Icons.switch_video,
                      onTap: () => _votar('otra_vista'),
                      outlined: true,
                    ),
                  ),
                ]),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildFinal(String msg, Color color, IconData icon,
      {bool showSpinner = false}) {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          if (showSpinner)
            SizedBox(
              width: 80,
              height: 80,
              child: CircularProgressIndicator(color: color, strokeWidth: 5),
            )
          else
            Icon(icon, size: 100, color: color),
          const SizedBox(height: 28),
          Text(msg,
              style: TextStyle(
                  fontSize: 30,
                  fontWeight: FontWeight.bold,
                  color: color)),
        ],
      ),
    );
  }

  Widget _buildBanner() {
    return Positioned(
      top: 0,
      left: 0,
      right: 0,
      child: Container(
        color: const Color(0xFF1A3A5C),
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
        child: Row(children: [
          const Icon(Icons.notifications_active, color: Colors.amber),
          const SizedBox(width: 12),
          Expanded(
            child: Text(_notificacion!,
                style: const TextStyle(fontSize: 16, color: Colors.white)),
          ),
        ]),
      ),
    );
  }
}

// ── Widgets auxiliares ─────────────────────────────────────────────────────────

class _VotoBtn extends StatelessWidget {
  final String label;
  final Color color;
  final IconData icon;
  final VoidCallback onTap;
  final bool outlined;

  const _VotoBtn({
    required this.label,
    required this.color,
    required this.icon,
    required this.onTap,
    this.outlined = false,
  });

  @override
  Widget build(BuildContext context) {
    if (outlined) {
      return OutlinedButton.icon(
        onPressed: onTap,
        icon: Icon(icon, color: color),
        label: Text(label, style: TextStyle(color: color, fontSize: 14)),
        style: OutlinedButton.styleFrom(
          side: BorderSide(color: color),
          padding: const EdgeInsets.symmetric(vertical: 18),
        ),
      );
    }
    return ElevatedButton.icon(
      onPressed: onTap,
      icon: Icon(icon),
      label: Text(label, style: const TextStyle(fontSize: 14)),
      style: ElevatedButton.styleFrom(
        backgroundColor: color,
        foregroundColor: Colors.white,
        padding: const EdgeInsets.symmetric(vertical: 18),
      ),
    );
  }
}

class _ManiquiWidget extends StatelessWidget {
  final String base64Data;

  const _ManiquiWidget({required this.base64Data});

  @override
  Widget build(BuildContext context) {
    try {
      final raw = base64Data.contains(',')
          ? base64Data.split(',').last
          : base64Data;
      final bytes = Uint8List.fromList(base64Decode(raw));
      return ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: Image.memory(bytes, fit: BoxFit.contain),
      );
    } catch (_) {
      return const Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(Icons.image_not_supported, size: 60, color: Colors.white30),
            SizedBox(height: 8),
            Text('Maniqui no disponible',
                style: TextStyle(color: Colors.white30)),
          ],
        ),
      );
    }
  }
}

/// Reproductor con dos vistas: video crudo (default — lo que el árbitro
/// necesita para juzgar) y análisis IA con skeleton + UKE/TORI (demostrativo).
class _ClipWidget extends StatefulWidget {
  final String rawUrl;
  final String? annotatedUrl;
  const _ClipWidget({required this.rawUrl, this.annotatedUrl});

  @override
  State<_ClipWidget> createState() => _ClipWidgetState();
}

class _ClipWidgetState extends State<_ClipWidget> {
  late final Player _player;
  late final VideoController _controller;
  bool _showAnnotated = false;

  @override
  void initState() {
    super.initState();
    _player = Player();
    _controller = VideoController(_player);
    _player.setPlaylistMode(PlaylistMode.loop);
    _player.open(Media(widget.rawUrl));
  }

  void _switchView(bool annotated) {
    if (_showAnnotated == annotated || widget.annotatedUrl == null) return;
    setState(() => _showAnnotated = annotated);
    _player.open(Media(annotated ? widget.annotatedUrl! : widget.rawUrl));
  }

  @override
  void dispose() {
    _player.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(children: [
      if (widget.annotatedUrl != null)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: SegmentedButton<bool>(
            segments: const [
              ButtonSegment(
                  value: false,
                  label: Text('VIDEO CRUDO'),
                  icon: Icon(Icons.videocam)),
              ButtonSegment(
                  value: true,
                  label: Text('ANÁLISIS IA'),
                  icon: Icon(Icons.polyline)),
            ],
            selected: {_showAnnotated},
            onSelectionChanged: (s) => _switchView(s.first),
            style: SegmentedButton.styleFrom(
              selectedBackgroundColor:
                  theme.colorScheme.primary.withOpacity(0.25),
              selectedForegroundColor: theme.colorScheme.primary,
              foregroundColor: Colors.white60,
              side: BorderSide(color: Colors.white.withOpacity(0.15)),
              textStyle: const TextStyle(
                  fontSize: 12, fontWeight: FontWeight.w600, letterSpacing: 1),
            ),
          ),
        ),
      Expanded(
        child: ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: Video(
            controller: _controller,
            controls: NoVideoControls,
          ),
        ),
      ),
    ]);
  }
}
