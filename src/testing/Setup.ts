/**
 * Общая защита прогона. Код, который ищет `terminal-browser`, не должен найти настоящий: в нём рабочая
 * сессия Slack. Тест, которому браузер нужен, подкладывает `FakeBrowser`.
 */
process.env["PATH"] = "/nonexistent";
/** Тест, который забыл передать свой каталог, упадёт, а не откроет `~/.tslack`. */
process.env["TSLACK_HOME"] = "/nonexistent/tslack";
// От терминала, в котором запущен прогон, вывод `tuidom` зависеть не должен.
delete process.env["TMUX"];
