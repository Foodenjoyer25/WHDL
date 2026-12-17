-- @top tb
-- @expect error
-- @ghdl skip GHDL does not report the missing value: it runs with DEPTH = positive'left (1)
-- @why the top-level entity has a generic with no default value and none is given: elaboration fails
entity tb is generic (DEPTH : positive); end;
architecture sim of tb is
begin
  process begin
    report "depth " & integer'image(DEPTH);
    wait;
  end process;
end;
