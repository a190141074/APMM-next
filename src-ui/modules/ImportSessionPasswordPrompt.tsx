// 密码重验视图只持有受控输入；来源、版本及解密结果由会话命令决定。
type Props = {
  paths: string[];
  passwords: Record<string, string>;
  disabled: boolean;
  onPassword: (path: string, password: string) => void;
  onClose: () => void;
  onUnlock: () => void;
};
export function ImportSessionPasswordPrompt({
  paths,
  passwords,
  disabled,
  onPassword,
  onClose,
  onUnlock,
}: Props) {
  return (
    <>
      <p>
        会话已保留。请重新输入原包密码，校验原包身份、完整内容与本会话暂存后继续；密码不会写入会话或任务历史。
      </p>
      {paths.map((path) => (
        <label className="field" key={path}>
          原包：{path}
          <input
            type="password"
            autoComplete="off"
            value={passwords[path] || ""}
            onChange={(event) => onPassword(path, event.target.value)}
          />
        </label>
      ))}
      <div className="dialog-footer">
        <button className="button" disabled={disabled} onClick={onClose}>
          保留并关闭
        </button>
        <button
          className="button primary"
          disabled={
            disabled || !paths.length || paths.some((path) => !passwords[path])
          }
          onClick={onUnlock}
        >
          校验原包并继续
        </button>
      </div>
    </>
  );
}
