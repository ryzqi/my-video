"""只读采样 Windows 物理内存与提交额度；不修改分页文件或系统设置。"""

from __future__ import annotations

import ctypes
import os


class _MemoryStatus(ctypes.Structure):
    _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32)] + [
        (name, ctypes.c_uint64) for name in (
            "physical_total", "physical_free", "commit_limit", "commit_free",
            "virtual_total", "virtual_free", "extended_free",
        )
    ]


def memory_status() -> dict[str, int] | None:
    """返回字节数；非 Windows 系统返回 None，不作额度判断。"""
    if os.name != "nt":
        return None
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GlobalMemoryStatusEx.argtypes = [ctypes.POINTER(_MemoryStatus)]
    kernel.GlobalMemoryStatusEx.restype = ctypes.c_int
    snapshot = _MemoryStatus()
    snapshot.length = ctypes.sizeof(snapshot)
    if not kernel.GlobalMemoryStatusEx(ctypes.byref(snapshot)):
        raise ctypes.WinError(ctypes.get_last_error())
    return {name: int(getattr(snapshot, name)) for name in
            ("physical_total", "physical_free", "commit_limit", "commit_free")}
