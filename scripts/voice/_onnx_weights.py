"""为固定 CosyVoice3 ONNX 创建轻量图，TensorRT 直接从原文件的偏移读取权重。"""

import mmap
import os
from pathlib import Path


def _integer(data, offset):
    value = 0
    shift = 0
    while True:
        byte = data[offset]
        value |= (byte & 127) << shift
        offset += 1
        if byte < 128:
            return value, offset
        shift += 7


def _fields(data, start, end):
    offset = start
    while offset < end:
        tag, value = _integer(data, offset)
        number, wire = tag >> 3, tag & 7
        if wire == 2:
            size, value = _integer(data, value)
            next_offset = value + size
        elif wire == 0:
            _, next_offset = _integer(data, value)
        elif wire in (1, 5):
            next_offset = value + (8 if wire == 1 else 4)
        else:
            raise ValueError(f"ONNX 不支持的 protobuf wire type {wire}")
        if next_offset > end:
            raise ValueError("ONNX 字段长度超出文件")
        yield number, offset, value, next_offset
        offset = next_offset


def _varint(value):
    result = bytearray()
    while value >= 128:
        result.append((value & 127) | 128)
        value >>= 7
    result.append(value)
    return result


def _field(number, payload):
    return _varint((number << 3) | 2) + _varint(len(payload)) + payload


def _tensor(data, start, end, filename):
    result = bytearray()
    for number, offset, value, next_offset in _fields(data, start, end):
        if number != 9:  # TensorProto.raw_data
            result.extend(data[offset:next_offset])
            continue
        for key, item in (("location", filename), ("offset", str(value)), ("length", str(next_offset - value))):
            entry = _field(1, key.encode()) + _field(2, item.encode())
            result.extend(_field(13, entry))  # TensorProto.external_data
        result.extend(_varint(14 << 3) + _varint(1))  # TensorProto.data_location = EXTERNAL
    return result


def external_weights(source: Path, directory: Path) -> Path:
    """仅在调用者的临时目录内创建索引和同卷硬链接；原 ONNX 权重始终只读。"""
    weights = directory / "weight-source.data"
    os.link(source, weights)
    result = bytearray()
    with source.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
        for number, offset, value, end in _fields(data, 0, len(data)):
            if number != 7:  # ModelProto.graph
                result.extend(data[offset:end])
                continue
            graph = bytearray()
            for field, initial, content, finish in _fields(data, value, end):
                if field == 5:  # GraphProto.initializer
                    graph.extend(_field(field, _tensor(data, content, finish, weights.name)))
                else:
                    graph.extend(data[initial:finish])
            result.extend(_field(number, graph))
    path = directory / "estimator.onnx"
    path.write_bytes(result)
    return path
