"""使用 Windows 原生 ctypes 采集根进程与进程树的真实时间和内存。

该采样器只读进程信息，不枚举窗口、不切换桌面、不终止进程。
"""
from __future__ import annotations

import argparse
import ctypes as c
import json
import os
import sys
import time
from ctypes import wintypes as w

if os.name != "nt":
    raise SystemExit("reference-process-sampler.py 仅支持 Windows")

kernel32 = c.WinDLL("kernel32", use_last_error=True)
psapi = c.WinDLL("psapi", use_last_error=True)

TH32CS_SNAPPROCESS = 0x00000002
PROCESS_QUERY_INFORMATION = 0x0400
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
PROCESS_VM_READ = 0x0010
FILETIME_EPOCH_OFFSET = 116444736000000000

class FILETIME(c.Structure):
    _fields_ = [("dwLowDateTime", w.DWORD), ("dwHighDateTime", w.DWORD)]

class PROCESSENTRY32W(c.Structure):
    _fields_ = [
        ("dwSize", w.DWORD), ("cntUsage", w.DWORD), ("th32ProcessID", w.DWORD),
        ("th32DefaultHeapID", c.POINTER(c.c_ulong)), ("th32ModuleID", w.DWORD),
        ("cntThreads", w.DWORD), ("th32ParentProcessID", w.DWORD),
        ("pcPriClassBase", c.c_long), ("dwFlags", w.DWORD),
        ("szExeFile", w.WCHAR * 260),
    ]

class PROCESS_MEMORY_COUNTERS_EX(c.Structure):
    _fields_ = [
        ("cb", w.DWORD), ("PageFaultCount", w.DWORD),
        ("PeakWorkingSetSize", c.c_size_t), ("WorkingSetSize", c.c_size_t),
        ("QuotaPeakPagedPoolUsage", c.c_size_t), ("QuotaPagedPoolUsage", c.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", c.c_size_t), ("QuotaNonPagedPoolUsage", c.c_size_t),
        ("PagefileUsage", c.c_size_t), ("PeakPagefileUsage", c.c_size_t),
        ("PrivateUsage", c.c_size_t),
    ]

kernel32.CreateToolhelp32Snapshot.argtypes = [w.DWORD, w.DWORD]
kernel32.CreateToolhelp32Snapshot.restype = w.HANDLE
kernel32.Process32FirstW.argtypes = [w.HANDLE, c.POINTER(PROCESSENTRY32W)]
kernel32.Process32FirstW.restype = w.BOOL
kernel32.Process32NextW.argtypes = [w.HANDLE, c.POINTER(PROCESSENTRY32W)]
kernel32.Process32NextW.restype = w.BOOL
kernel32.CloseHandle.argtypes = [w.HANDLE]
kernel32.CloseHandle.restype = w.BOOL
kernel32.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]
kernel32.OpenProcess.restype = w.HANDLE
kernel32.GetProcessTimes.argtypes = [w.HANDLE, c.POINTER(FILETIME), c.POINTER(FILETIME), c.POINTER(FILETIME), c.POINTER(FILETIME)]
kernel32.GetProcessTimes.restype = w.BOOL
psapi.GetProcessMemoryInfo.argtypes = [w.HANDLE, c.POINTER(PROCESS_MEMORY_COUNTERS_EX), w.DWORD]
psapi.GetProcessMemoryInfo.restype = w.BOOL

def close(handle):
    if handle and handle != w.HANDLE(-1).value:
        kernel32.CloseHandle(handle)

def process_rows():
    snapshot = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if snapshot == w.HANDLE(-1).value:
        raise c.WinError(c.get_last_error())
    rows = []
    try:
        item = PROCESSENTRY32W()
        item.dwSize = c.sizeof(item)
        if not kernel32.Process32FirstW(snapshot, c.byref(item)):
            return rows
        while True:
            rows.append({"pid": int(item.th32ProcessID), "parentPid": int(item.th32ParentProcessID), "image": item.szExeFile})
            if not kernel32.Process32NextW(snapshot, c.byref(item)):
                break
    finally:
        close(snapshot)
    return rows

def descendants(root_pid):
    rows = process_rows()
    children = {}
    for row in rows:
        children.setdefault(row["parentPid"], []).append(row)
    out = []
    queue = [root_pid]
    seen = set()
    while queue:
        pid = queue.pop(0)
        if pid in seen:
            continue
        seen.add(pid)
        found = next((row for row in rows if row["pid"] == pid), {"pid": pid, "parentPid": None, "image": ""})
        out.append(found)
        queue.extend(row["pid"] for row in children.get(pid, []))
    return out

def open_process(pid):
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, False, pid)
    if handle:
        return handle
    return kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)

def created_epoch_ms(pid):
    handle = open_process(pid)
    if not handle:
        return None
    try:
        created, exited, kernel, user = FILETIME(), FILETIME(), FILETIME(), FILETIME()
        if not kernel32.GetProcessTimes(handle, c.byref(created), c.byref(exited), c.byref(kernel), c.byref(user)):
            return None
        ticks = (int(created.dwHighDateTime) << 32) | int(created.dwLowDateTime)
        return (ticks - FILETIME_EPOCH_OFFSET) / 10000
    finally:
        close(handle)

def memory(pid):
    handle = open_process(pid)
    if not handle:
        return None
    try:
        counters = PROCESS_MEMORY_COUNTERS_EX()
        counters.cb = c.sizeof(counters)
        if not psapi.GetProcessMemoryInfo(handle, c.byref(counters), counters.cb):
            return None
        return {
            "workingSetBytes": int(counters.WorkingSetSize),
            "peakWorkingSetBytes": int(counters.PeakWorkingSetSize),
            "privateBytes": int(counters.PrivateUsage),
            "pagefileBytes": int(counters.PagefileUsage),
        }
    finally:
        close(handle)

def sample(root_pid):
    sample_started_epoch_ms = time.time() * 1000
    discovered = descendants(root_pid)
    processes = []
    unreadable = []
    for process in discovered:
        values = memory(process["pid"])
        if values is not None:
            processes.append({**process, **values})
        else:
            unreadable.append(process["pid"])
    root = next((row for row in processes if row["pid"] == root_pid), None)
    sample_ended_epoch_ms = time.time() * 1000
    return {
        "epochMs": int((sample_started_epoch_ms + sample_ended_epoch_ms) / 2),
        "sampleWindowMs": sample_ended_epoch_ms - sample_started_epoch_ms,
        "rootPid": root_pid,
        "root": root,
        "processes": processes,
        "discoveredProcessCount": len(discovered),
        "unreadablePids": unreadable,
    }

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--interval-ms", type=int, default=200)
    parser.add_argument("--duration-ms", type=int, default=0)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--output")
    args = parser.parse_args()
    if args.pid <= 0:
        raise SystemExit("pid 无效")
    start = time.monotonic()
    if args.once:
        print(json.dumps({"rootPid": args.pid, "createdEpochMs": created_epoch_ms(args.pid)}, ensure_ascii=False), flush=True)
        print(json.dumps(sample(args.pid), ensure_ascii=False), flush=True)
        return
    output = open(args.output, "w", encoding="utf-8") if args.output else None
    try:
        while True:
            row = sample(args.pid)
            row["createdEpochMs"] = created_epoch_ms(args.pid)
            encoded = json.dumps(row, ensure_ascii=False)
            if output:
                output.write(encoded + "\n"); output.flush()
            else:
                print(encoded, flush=True)
            if args.duration_ms and (time.monotonic() - start) * 1000 >= args.duration_ms:
                break
            time.sleep(max(args.interval_ms, 20) / 1000)
    finally:
        if output:
            output.close()

if __name__ == "__main__":
    main()
