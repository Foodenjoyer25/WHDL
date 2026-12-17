-- @top tb
-- @expect error
-- @why "a or b and c" without parentheses is illegal VHDL; NVC accepted it until WHDL's vhdl-mixed-logical-ops patch
library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  signal a, b, c, y : std_logic;
begin
  y <= a or b and c;
end;
