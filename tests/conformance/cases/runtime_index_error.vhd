-- @top tb
-- @expect failure
-- @ghdl no-messages the runtime error is worded differently (NVC: "index 8 outside of ...", GHDL: "index (8) out of bounds ...")
-- @ghdl no-waves GHDL does not dump arrays of vectors, and the testbench has no other signal
-- @why an array index out of range at run time ends the run in failure, after the reports before it
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  type mem_t is array (0 to 7) of std_logic_vector(7 downto 0);
  signal mem : mem_t := (others => x"00");
begin
  process
    variable addr : natural := 0;
  begin
    loop
      mem(addr) <= std_logic_vector(to_unsigned(addr, 8));
      wait for 10 ns;
      report "wrote " & integer'image(addr);
      addr := addr + 1;
    end loop;
  end process;
end;
