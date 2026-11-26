//! 工坊领域入口；目录、归档、安装与作者流程分别拥有自己的状态。
//! 修改说明（2026-11-26）：补充发布者验签公钥的公开用途。
use crate::*;
use base64::Engine;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
mod archive;
pub(crate) mod attribution;
#[cfg(test)]
#[path = "../../test/rust/workshop/behavior_tests.rs"]
mod behavior_tests;
mod catalog;
mod install;
mod plan;
mod publication;
#[cfg(test)]
#[path = "../../test/rust/workshop/publication_roundtrip_tests.rs"]
mod publication_roundtrip_tests;
#[cfg(test)]
#[path = "../../test/rust/workshop/publication_tests.rs"]
mod publication_tests;
#[cfg(test)]
#[path = "../../test/rust/workshop/tests.rs"]
mod tests;
mod types;
pub(crate) use archive::validate_png;
use archive::*;
pub(crate) use catalog::safe_source;
use catalog::*;
pub(crate) use catalog::{workshop_image, workshop_list};
pub(crate) use install::{workshop_install, workshop_uninstall};
pub(crate) use plan::workshop_preflight;
pub(crate) use plan::InstallRequest;
pub(crate) use types::*;
const MAX_MANIFEST: u64 = 2 * 1024 * 1024;
const MAX_ARCHIVE: u64 = 64 * 1024 * 1024;
const MAX_UNPACKED: u64 = 256 * 1024 * 1024;
// 此值为 Ed25519 发布者公钥，仅用于验证工坊清单签名，可以公开；签名私钥不得放入仓库。
const PUBLISHER_KEY_B64: &str = "UI39wMOvv7FSpxLE4fOlkOv/QK4yPMrk6eblJNTS8zU=";
