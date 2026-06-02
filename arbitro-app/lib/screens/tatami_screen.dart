import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import '../services/ws_service.dart';
import 'arbitro_screen.dart';
import 'connection_screen.dart';

class TatamiScreen extends StatefulWidget {
  final String serverIp;
  final String nombre;

  const TatamiScreen(
      {super.key, required this.serverIp, required this.nombre});

  @override
  State<TatamiScreen> createState() => _TatamiScreenState();
}

class _TatamiScreenState extends State<TatamiScreen> {
  List<String> _tatamis = [];
  bool _loading = true;
  String? _error;
  String? _connecting;

  @override
  void initState() {
    super.initState();
    _loadTatamis();
  }

  Future<void> _loadTatamis() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final resp = await http
          .get(Uri.parse('http://${widget.serverIp}:8000/tatamis'))
          .timeout(const Duration(seconds: 5));
      final data = jsonDecode(resp.body) as Map<String, dynamic>;
      setState(() {
        _tatamis = List<String>.from(data['tatamis'] as List);
        _loading = false;
      });
    } catch (e) {
      setState(() {
        _error = 'Error al cargar tatamis:\n$e';
        _loading = false;
      });
    }
  }

  Future<void> _selectTatami(String tatami) async {
    setState(() => _connecting = tatami);
    try {
      await WsService().connect(widget.serverIp, widget.nombre, tatami);
      if (!mounted) return;
      Navigator.pushReplacement(
        context,
        MaterialPageRoute(
          builder: (_) =>
              ArbitroScreen(nombre: widget.nombre, tatami: tatami),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Error al conectar al WebSocket: $e'),
          backgroundColor: Colors.red,
        ),
      );
      setState(() => _connecting = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        backgroundColor: const Color(0xFF0F0F1A),
        title: Row(children: [
          Text(
            'VAR-IA-JUDO',
            style: TextStyle(
                color: theme.colorScheme.primary, fontWeight: FontWeight.bold),
          ),
          const SizedBox(width: 16),
          Text(widget.nombre,
              style: const TextStyle(color: Colors.white60, fontSize: 16)),
        ]),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back),
          onPressed: () => Navigator.pushReplacement(
            context,
            MaterialPageRoute(builder: (_) => const ConnectionScreen()),
          ),
        ),
      ),
      body: Center(
        child: SizedBox(
          width: 400,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text('Selecciona tu tatami',
                  style: theme.textTheme.headlineSmall),
              const SizedBox(height: 8),
              Text('Bienvenido, ${widget.nombre}',
                  style: const TextStyle(color: Colors.white60)),
              const SizedBox(height: 48),
              if (_loading)
                const CircularProgressIndicator()
              else if (_error != null)
                Column(children: [
                  Text(_error!,
                      style: const TextStyle(color: Colors.red),
                      textAlign: TextAlign.center),
                  const SizedBox(height: 20),
                  ElevatedButton.icon(
                    onPressed: _loadTatamis,
                    icon: const Icon(Icons.refresh),
                    label: const Text('Reintentar'),
                  ),
                ])
              else
                ..._tatamis.map((t) => Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: SizedBox(
                        width: double.infinity,
                        height: 64,
                        child: ElevatedButton(
                          onPressed: _connecting == null
                              ? () => _selectTatami(t)
                              : null,
                          child: _connecting == t
                              ? const SizedBox(
                                  width: 24,
                                  height: 24,
                                  child: CircularProgressIndicator(
                                      color: Colors.white, strokeWidth: 2),
                                )
                              : Text(t,
                                  style: const TextStyle(fontSize: 20)),
                        ),
                      ),
                    )),
            ],
          ),
        ),
      ),
    );
  }
}
