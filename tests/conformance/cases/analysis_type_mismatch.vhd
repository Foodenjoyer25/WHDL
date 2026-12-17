-- @top tb
-- @expect error
-- @why assigning an integer to a std_logic_vector without a conversion
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  signal v : std_logic_vector(3 downto 0);
  signal n : integer := 5;
begin
  v <= n;
end;
