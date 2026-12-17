-- @top tb
-- @why textio to a file, then reading it back (file_open, endfile, readline, read with a good flag), in the job's directory
use std.textio.all;
entity tb is end;
architecture sim of tb is
begin
  process
    file f : text;
    variable l : line;
    variable n, total : integer := 0;
    variable ok : boolean;
    variable status : file_open_status;
  begin
    file_open(status, f, "numbers.txt", write_mode);
    report "open for writing: " & file_open_status'image(status);
    for i in 1 to 5 loop write(l, i * 7); write(l, string'(" x")); writeline(f, l); end loop;
    file_close(f);
    file_open(f, "numbers.txt", read_mode);
    while not endfile(f) loop
      readline(f, l);
      read(l, n, ok);
      if ok then total := total + n; end if;
    end loop;
    file_close(f);
    report "total read back: " & integer'image(total);
    file_open(status, f, "missing.txt", read_mode);
    report "open a missing file: " & file_open_status'image(status);
    wait;
  end process;
end;
