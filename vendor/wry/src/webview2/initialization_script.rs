// WebView2 会在全部框架执行文档初始化脚本；本模块落实调用方要求的主框架限制。

pub(super) fn source(script: String, for_main_frame_only: bool) -> String {
  if for_main_frame_only {
    // 在创建文档时阻止子框架获取 Tauri 的初始化状态和调用密钥。
    // 保留末尾换行，避免原脚本的行注释吞掉保护块的右花括号。
    format!("if (window.top === window) {{\n{script}\n}}")
  } else {
    script
  }
}

#[cfg(test)]
mod tests {
  use super::source;
  use std::process::Command;

  fn execute(script: String, subframe: bool, expectations: &str) {
    let setup = format!(
      r#"const assert = require('node:assert/strict');
const vm = require('node:vm');
const scope = {{ marker: 7 }};
scope.window = scope;
scope.top = {} ? {{}} : scope;
const context = vm.createContext(scope);
vm.runInContext(process.argv[1], context);
{}"#,
      subframe, expectations
    );
    let node = std::env::var_os("APMM_TEST_NODE").unwrap_or_else(|| "node".into());
    let output = Command::new(node)
      .arg("-e")
      .arg(setup)
      .arg(script)
      .output()
      .unwrap();
    assert!(
      output.status.success(),
      "{}",
      String::from_utf8_lossy(&output.stderr)
    );
  }

  #[test]
  fn protected_script_executes_in_main_frame() {
    execute(
      source("window.transport = { secret: 'private-key' };".into(), true),
      false,
      "assert.equal(scope.transport.secret, 'private-key');",
    );
  }

  #[test]
  fn protected_script_never_executes_in_subframe() {
    execute(
      source(
        "window.transport = { secret: 'private-key' }; throw Error('executed');".into(),
        true,
      ),
      true,
      "assert.equal(Object.hasOwn(scope, 'transport'), false);",
    );
  }

  #[test]
  fn unrestricted_script_remains_exactly_unchanged() {
    let script = "window.transport = { secret: 'public' }; // trailing comment";
    assert_eq!(source(script.into(), false), script);
    execute(
      source(script.into(), false),
      true,
      "assert.equal(scope.transport.secret, 'public');",
    );
  }

  #[test]
  fn protected_script_keeps_global_var_this_and_trailing_comment() {
    execute(
      source(
        "var mainValue = 8; this.marker += mainValue; // trailing comment".into(),
        true,
      ),
      false,
      "assert.equal(scope.mainValue, 8); assert.equal(scope.marker, 15);",
    );
  }

  #[test]
  fn protected_script_keeps_tauri_style_closures() {
    execute(
      source(
        "(function () { 'use strict'; const key = 'private-key'; Object.defineProperty(window, '__TAURI_INTERNALS__', { value: { invoke: () => key }, writable: false }); })();".into(),
        true,
      ),
      false,
      "assert.equal(scope.__TAURI_INTERNALS__.invoke(), 'private-key'); assert.equal(Object.getOwnPropertyDescriptor(scope, '__TAURI_INTERNALS__').writable, false);",
    );
  }
}
