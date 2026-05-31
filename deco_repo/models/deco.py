"""
models/deco.py — Stub de DECO reconstruido desde el checkpoint.
Arquitectura reverse-engineered del fichero deco_model.pth (3710 keys).

Componentes:
  encoder_sem + encoder_part : HRNet-W32 (branches [32, 64, 128, 256])
  cross_att                  : CrossAttention bidireccional + ChannelNorm
  decoder_part               : ConvTranspose2d → 26 partes SMPL-X
  decoder_sem                : ConvTranspose2d → 133 clases semánticas
  classif                    : MLP 480 → 4096 → 6890 vértices

Salida de forward():
  {"contact_body_parts": Tensor[B, H, W, 26]}
  → xai.py lo consume con .mean(dim=(1,2)) para obtener 26 activaciones.
"""

import torch
import torch.nn as nn
import torch.nn.functional as F

BN_MOM = 0.1  # BatchNorm momentum usado en DECO


# ────────────────────────────────────── bloques básicos ───────────────────────

class BasicBlock(nn.Module):
    expansion = 1

    def __init__(self, in_planes, planes, stride=1, downsample=None):
        super().__init__()
        self.conv1      = nn.Conv2d(in_planes, planes, 3, stride=stride, padding=1, bias=False)
        self.bn1        = nn.BatchNorm2d(planes, momentum=BN_MOM)
        self.relu       = nn.ReLU(inplace=True)
        self.conv2      = nn.Conv2d(planes, planes, 3, padding=1, bias=False)
        self.bn2        = nn.BatchNorm2d(planes, momentum=BN_MOM)
        self.downsample = downsample

    def forward(self, x):
        out = self.relu(self.bn1(self.conv1(x)))
        out = self.bn2(self.conv2(out))
        return self.relu(out + (self.downsample(x) if self.downsample else x))


class Bottleneck(nn.Module):
    expansion = 4

    def __init__(self, in_planes, planes, stride=1, downsample=None):
        super().__init__()
        self.conv1      = nn.Conv2d(in_planes, planes, 1, bias=False)
        self.bn1        = nn.BatchNorm2d(planes, momentum=BN_MOM)
        self.conv2      = nn.Conv2d(planes, planes, 3, stride=stride, padding=1, bias=False)
        self.bn2        = nn.BatchNorm2d(planes, momentum=BN_MOM)
        self.conv3      = nn.Conv2d(planes, planes * 4, 1, bias=False)
        self.bn3        = nn.BatchNorm2d(planes * 4, momentum=BN_MOM)
        self.relu       = nn.ReLU(inplace=True)
        self.downsample = downsample

    def forward(self, x):
        out = self.relu(self.bn1(self.conv1(x)))
        out = self.relu(self.bn2(self.conv2(out)))
        out = self.bn3(self.conv3(out))
        return self.relu(out + (self.downsample(x) if self.downsample else x))


def _make_bottleneck_layer(in_planes, planes, num_blocks):
    """Crea la capa layer1 de HRNet (Bottleneck × num_blocks)."""
    ds = nn.Sequential(
        nn.Conv2d(in_planes, planes * 4, 1, bias=False),
        nn.BatchNorm2d(planes * 4, momentum=BN_MOM),
    ) if in_planes != planes * 4 else None
    layers = [Bottleneck(in_planes, planes, downsample=ds)]
    for _ in range(1, num_blocks):
        layers.append(Bottleneck(planes * 4, planes))
    return nn.Sequential(*layers)


# ────────────────────────────────────── HRNet ─────────────────────────────────

class HighResolutionModule(nn.Module):
    """Un módulo multi-resolución de HRNet: ramas paralelas + fusión."""

    def __init__(self, num_branches, num_channels, num_blocks_per_branch=4):
        super().__init__()
        self.num_branches = num_branches

        # Ramas paralelas: cada una es una secuencia de BasicBlocks
        self.branches = nn.ModuleList([
            nn.Sequential(*[BasicBlock(ch, ch) for _ in range(num_blocks_per_branch)])
            for ch in num_channels
        ])

        # Capas de fusión multi-escala
        self.fuse_layers = self._make_fuse_layers(num_channels)
        self.relu = nn.ReLU(inplace=True)

    def _make_fuse_layers(self, num_channels):
        fuse_layers = []
        for i in range(self.num_branches):
            row = []
            for j in range(self.num_branches):
                if j > i:
                    # Upsample: Conv1×1 + BN (el interpolate se hace en forward)
                    row.append(nn.Sequential(
                        nn.Conv2d(num_channels[j], num_channels[i], 1, bias=False),
                        nn.BatchNorm2d(num_channels[i], momentum=BN_MOM),
                    ))
                elif j == i:
                    row.append(None)   # identidad
                else:
                    # Downsample: (i−j) convoluciones stride-2 encadenadas
                    steps = []
                    for k in range(i - j):
                        is_last = (k == i - j - 1)
                        out_ch  = num_channels[i] if is_last else num_channels[j]
                        step    = [
                            nn.Conv2d(num_channels[j], out_ch, 3, stride=2, padding=1, bias=False),
                            nn.BatchNorm2d(out_ch, momentum=BN_MOM),
                        ]
                        if not is_last:
                            step.append(nn.ReLU(inplace=True))
                        steps.append(nn.Sequential(*step))
                    row.append(nn.Sequential(*steps))
            fuse_layers.append(nn.ModuleList(row))
        return nn.ModuleList(fuse_layers)

    def forward(self, x_list):
        y_list = [branch(x) for branch, x in zip(self.branches, x_list)]
        out = []
        for i in range(self.num_branches):
            s = y_list[i]
            for j in range(self.num_branches):
                if i == j:
                    continue
                yj  = y_list[j]
                mod = self.fuse_layers[i][j]
                if j > i:
                    # resolución menor → mayor: interpolate + conv1×1
                    yj = F.interpolate(yj, size=s.shape[2:], mode='bilinear', align_corners=True)
                    yj = mod(yj)
                else:
                    yj = mod(yj)
                s = s + yj
            out.append(self.relu(s))
        return out


def _make_transition(in_chs, out_chs):
    """Construye la ModuleList de transición entre stages."""
    n_pre, n_cur = len(in_chs), len(out_chs)
    layers = []
    for i in range(n_cur):
        if i < n_pre:
            if in_chs[i] != out_chs[i]:
                layers.append(nn.Sequential(
                    nn.Conv2d(in_chs[i], out_chs[i], 3, padding=1, bias=False),
                    nn.BatchNorm2d(out_chs[i], momentum=BN_MOM),
                    nn.ReLU(inplace=True),
                ))
            else:
                layers.append(None)
        else:
            # Nueva rama: necesita stride-2 desde la última rama existente
            steps = []
            for j in range(i + 1 - n_pre):
                out_ch = out_chs[i] if j == i - n_pre else in_chs[-1]
                steps.append(nn.Sequential(
                    nn.Conv2d(in_chs[-1], out_ch, 3, stride=2, padding=1, bias=False),
                    nn.BatchNorm2d(out_ch, momentum=BN_MOM),
                    nn.ReLU(inplace=True),
                ))
            layers.append(nn.Sequential(*steps))
    return nn.ModuleList(layers)


class HighResolutionNet(nn.Module):
    """HRNet-W32 completo, estructura coincide con deco_model.pth."""

    def __init__(self):
        super().__init__()
        # Stem: dos convoluciones stride-2 → resolución /4
        self.conv1 = nn.Conv2d(3,  64, 3, stride=2, padding=1, bias=False)
        self.bn1   = nn.BatchNorm2d(64, momentum=BN_MOM)
        self.conv2 = nn.Conv2d(64, 64, 3, stride=2, padding=1, bias=False)
        self.bn2   = nn.BatchNorm2d(64, momentum=BN_MOM)
        self.relu  = nn.ReLU(inplace=True)

        # Layer1: 4 Bottlenecks → 256 canales
        self.layer1 = _make_bottleneck_layer(64, 64, 4)

        # Transiciones y stages (widths: [32, 64, 128, 256])
        self.transition1 = _make_transition([256],        [32, 64])
        self.stage2      = nn.ModuleList([HighResolutionModule(2, [32, 64])])

        self.transition2 = _make_transition([32, 64],     [32, 64, 128])
        self.stage3      = nn.ModuleList([HighResolutionModule(3, [32, 64, 128])       for _ in range(4)])

        self.transition3 = _make_transition([32, 64, 128], [32, 64, 128, 256])
        self.stage4      = nn.ModuleList([HighResolutionModule(4, [32, 64, 128, 256]) for _ in range(3)])

        # Capa auxiliar de heatmaps (no usada en inferencia DECO)
        self.final_layer = nn.Conv2d(32, 24, 1)

    def forward(self, x):
        # Stem
        x = self.relu(self.bn1(self.conv1(x)))
        x = self.relu(self.bn2(self.conv2(x)))
        x = self.layer1(x)   # [B, 256, H/4, W/4]

        # Stage 2: transition1 trabaja sobre x (tensor único)
        xl = [tr(x) if tr is not None else x for tr in self.transition1]
        for mod in self.stage2:
            xl = mod(xl)

        # Stage 3
        xl3 = []
        for i, tr in enumerate(self.transition2):
            src = xl[i] if i < len(xl) else xl[-1]
            xl3.append(tr(src) if tr is not None else xl[i])
        xl = xl3
        for mod in self.stage3:
            xl = mod(xl)

        # Stage 4
        xl4 = []
        for i, tr in enumerate(self.transition3):
            src = xl[i] if i < len(xl) else xl[-1]
            xl4.append(tr(src) if tr is not None else xl[i])
        xl = xl4
        for mod in self.stage4:
            xl = mod(xl)

        # Concatenar las 4 ramas upsampled a resolución de la rama 0 → 480-ch
        H, W = xl[0].shape[2], xl[0].shape[3]
        feats = [xl[0]] + [
            F.interpolate(xl[i], size=(H, W), mode='bilinear', align_corners=True)
            for i in range(1, len(xl))
        ]
        return torch.cat(feats, dim=1)   # [B, 480, H/4, W/4]


class HRNetWrapper(nn.Module):
    """Envuelve HighResolutionNet bajo el atributo .encoder para coincidir con
    los nombres del checkpoint (encoder_sem.encoder.*, encoder_part.encoder.*)."""

    def __init__(self):
        super().__init__()
        self.encoder = HighResolutionNet()

    def forward(self, x):
        return self.encoder(x)


# ────────────────────────────────── CrossAttention ────────────────────────────

class CrossAttentionBlock(nn.Module):
    """Atención cruzada con Conv1d (coincide con query/key/value_conv en checkpoint)."""

    def __init__(self, channels=480):
        super().__init__()
        self.query_conv = nn.Conv1d(channels, channels, 1)
        self.key_conv   = nn.Conv1d(channels, channels, 1)
        self.value_conv = nn.Conv1d(channels, channels, 1)

    def forward(self, query, kv):
        B, C, H, W = query.shape
        q  = self.query_conv(query.view(B, C, -1))    # [B, C, HW]
        k  = self.key_conv(kv.view(B, C, -1))
        v  = self.value_conv(kv.view(B, C, -1))
        # Atención: Q^T @ K / sqrt(C)
        attn = torch.softmax(torch.bmm(q.transpose(1, 2), k) * (C ** -0.5), dim=-1)
        out  = torch.bmm(attn, v.transpose(1, 2))     # [B, HW, C]
        return out.transpose(1, 2).view(B, C, H, W)


class ChannelNorm(nn.Module):
    """Normalización canal-wise con peso/sesgo shape [1, C]
    (coincide con cross_att.layer_norm en checkpoint)."""

    def __init__(self, channels=480):
        super().__init__()
        self.weight = nn.Parameter(torch.ones(1, channels))
        self.bias   = nn.Parameter(torch.zeros(1, channels))

    def forward(self, x):
        mu  = x.mean(dim=1, keepdim=True)
        std = x.std(dim=1, keepdim=True).clamp(min=1e-5)
        w   = self.weight.unsqueeze(-1).unsqueeze(-1)  # [1, C, 1, 1]
        b   = self.bias.unsqueeze(-1).unsqueeze(-1)
        return (x - mu) / std * w + b


class CrossAttentionModule(nn.Module):
    def __init__(self, channels=480):
        super().__init__()
        self.cross_attn_1 = CrossAttentionBlock(channels)
        self.cross_attn_2 = CrossAttentionBlock(channels)
        self.layer_norm   = ChannelNorm(channels)

    def forward(self, feat_sem, feat_part):
        att1 = self.cross_attn_1(feat_sem, feat_part)
        att2 = self.cross_attn_2(att1,     feat_part)
        return self.layer_norm(feat_sem + att2)


# ─────────────────────────────────────── Decoders ────────────────────────────

class PartDecoder(nn.Module):
    """Decoder para las 26 partes SMPL-X.
    upsample.0 = ConvTranspose2d(480→26), upsample.3 = Conv2d(26→26)."""

    def __init__(self):
        super().__init__()
        self.upsample = nn.Sequential(
            nn.ConvTranspose2d(480, 26, 3, stride=2, padding=1, output_padding=1),
            nn.BatchNorm2d(26, momentum=BN_MOM),
            nn.ReLU(inplace=True),
            nn.Conv2d(26, 26, 3, padding=1),
            nn.BatchNorm2d(26, momentum=BN_MOM),
            nn.ReLU(inplace=True),
        )

    def forward(self, x):
        return self.upsample(x)


class SemDecoder(nn.Module):
    """Decoder semántico (133 categorías COCO)."""

    def __init__(self):
        super().__init__()
        self.upsample = nn.Sequential(
            nn.ConvTranspose2d(480, 133, 3, stride=2, padding=1, output_padding=1),
            nn.BatchNorm2d(133, momentum=BN_MOM),
            nn.ReLU(inplace=True),
            nn.Conv2d(133, 133, 3, padding=1),
            nn.BatchNorm2d(133, momentum=BN_MOM),
            nn.ReLU(inplace=True),
        )

    def forward(self, x):
        return self.upsample(x)


class Classif(nn.Module):
    """MLP 480 → 4096 → 6890 vértices SMPL-X."""

    def __init__(self):
        super().__init__()
        self.classifier = nn.Sequential(
            nn.Linear(480, 4096),
            nn.ReLU(inplace=True),
            nn.Linear(4096, 6890),
        )

    def forward(self, x):
        x = F.adaptive_avg_pool2d(x, 1).flatten(1)
        return self.classifier(x)


# ──────────────────────────────────────── DECO ───────────────────────────────

class DECO(nn.Module):
    """
    Modelo de contacto corporal DECO.
    Uso:
        deco = DECO("hrnet", True, device)
        out  = deco(image_tensor)   # image_tensor: [B, 3, 224, 224]
        part_logits = out["contact_body_parts"]  # [B, H, W, 26]
    """

    def __init__(self, backbone="hrnet", pretrained=True, device=None):  # noqa: ARG002
        super().__init__()
        self.encoder_sem  = HRNetWrapper()
        self.encoder_part = HRNetWrapper()
        self.cross_att    = CrossAttentionModule()
        self.decoder_sem  = SemDecoder()
        self.decoder_part = PartDecoder()
        self.classif      = Classif()

    def forward(self, x):
        feat_sem  = self.encoder_sem(x)    # [B, 480, H/4, W/4]
        feat_part = self.encoder_part(x)   # [B, 480, H/4, W/4]
        fused     = self.cross_att(feat_sem, feat_part)

        part_map  = self.decoder_part(fused)               # [B, 26, H/2, W/2]
        part_map  = part_map.permute(0, 2, 3, 1).contiguous()  # [B, H/2, W/2, 26]

        vert_contact = self.classif(fused)  # [B, 6890] — score de contacto por vértice SMPL

        return {"contact_body_parts": part_map, "vert_contact": vert_contact}
