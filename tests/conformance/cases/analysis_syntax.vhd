-- @top tb
-- @expect error
-- @why a missing semicolon
-- @ghdl no-lines NVC points at the token after the missing semicolon ("begin", line 7), GHDL at the end of line 6
entity tb is end;
architecture sim of tb is
  signal s : bit
begin
  s <= '1';
end;
