-- @top tb
-- @why std.env.finish with a status argument, from inside a procedure
entity tb is end;
architecture sim of tb is
  procedure done is begin report "finishing"; std.env.finish(0); end;
  signal s : bit;
begin
  s <= not s after 3 ns;
  process begin
    wait for 20 ns;
    done;
    wait;
  end process;
end;
