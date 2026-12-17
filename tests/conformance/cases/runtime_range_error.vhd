-- @top tb
-- @expect failure
-- @ghdl no-messages the runtime error is worded differently
-- @why a value outside a subtype's range (natural := -1) is a runtime error
entity tb is end;
architecture sim of tb is
  signal n : natural := 3;
begin
  process begin
    while true loop
      wait for 5 ns;
      report "n = " & integer'image(n);
      n <= n - 1;
    end loop;
  end process;
end;
