#!/bin/bash
set -euo pipefail
native_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
output_dir="${1:-$native_dir/build}"
mkdir -p -- "$output_dir"
output_dir="$(cd -- "$output_dir" && pwd)"
compiler="${RUSTC:-$HOME/.cargo/bin/rustc}"
if ! command -v "$compiler" >/dev/null 2>&1; then
  compiler="rustc"
fi
if ! command -v "$compiler" >/dev/null 2>&1; then
  echo "rustc tidak ditemukan" >&2
  exit 127
fi
linker="${RUST_LINKER:-${CC:-cc}}"
library="libsupervisor_ffi.so"
temporary="$(mktemp "$output_dir/.$library.XXXXXX")"
trap 'rm -f -- "$temporary"' EXIT
cd -- "$native_dir"
"$compiler" lib.rs --crate-type cdylib --edition 2021 -C opt-level=3 -C panic=abort -C strip=symbols -C "linker=$linker" -o "$temporary"
mv -f -- "$temporary" "$output_dir/$library"
printf 'Built: %s\n' "$output_dir/$library"
