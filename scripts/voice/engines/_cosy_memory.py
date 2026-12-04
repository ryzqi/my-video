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
    """返回字节数；其他系统不做 Windows 额度判断。"""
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


def require_commit_memory(minimum_mib: int) -> dict[str, int] | None:
    """在加载 CUDA DLL 前检查额度，避免本机已复现的提交耗尽和访问违例。"""
    snapshot = memory_status()
    if snapshot is not None and snapshot["commit_free"] < minimum_mib * 1024**2:
        free_mib = snapshot["commit_free"] // 1024**2
        physical_mib = snapshot["physical_free"] // 1024**2
        raise RuntimeError(
            f"Windows 可提交内存不足：需要至少 {minimum_mib} MiB，当前 {free_mib} MiB；"
            f"空闲物理内存 {physical_mib} MiB 不能代替提交额度。"
            "请释放应用占用后重试；本程序不修改系统分页文件。"
        )
    return snapshot
